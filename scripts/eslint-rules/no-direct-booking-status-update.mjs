const RAW_SQL_BOOKING_STATUS_UPDATE =
  /\bUPDATE\s+(?:public\.)?(?:"Booking"|booking)(?![\w"])\s+SET\b(?:(?!\bWHERE\b|\bRETURNING\b|;)[\s\S])*(?:"status"|(?<![\w"])status)\s*=/i;

const PRISMA_WRITE_METHODS = new Set([
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "upsert",
]);

const BOOKING_RELATION_KEYS = new Set([
  "booking",
  "bookings",
  "parentBooking",
  "rebookedBookings",
  "rebookedBooking",
]);

const NON_DATA_KEYS = new Set(["where", "select", "include", "orderBy"]);

function getPropertyName(node) {
  if (!node) return null;
  if (node.type === "Identifier" && !node.computed) return node.name;
  if (node.type === "Literal" && typeof node.value === "string")
    return node.value;
  return null;
}

function findObjectProperty(objectExpression, keyName) {
  if (!objectExpression || objectExpression.type !== "ObjectExpression") {
    return null;
  }
  return (
    objectExpression.properties.find(
      (prop) =>
        prop.type === "Property" &&
        !prop.computed &&
        getPropertyName(prop.key) === keyName,
    ) ?? null
  );
}

function nodeOrArrayHasStatus(node) {
  if (!node) return false;
  if (node.type === "ObjectExpression") {
    return findObjectProperty(node, "status") !== null;
  }
  if (node.type === "ArrayExpression") {
    return node.elements.some((el) => nodeOrArrayHasStatus(el));
  }
  return false;
}

function nestedOpDataHasStatus(opNode, opName) {
  if (!opNode) return false;
  if (opNode.type === "ArrayExpression") {
    return opNode.elements.some((el) => nestedOpDataHasStatus(el, opName));
  }
  if (opNode.type !== "ObjectExpression") return false;

  if (opName === "update") {
    const dataProp = findObjectProperty(opNode, "data");
    if (dataProp) return nodeOrArrayHasStatus(dataProp.value);
    return findObjectProperty(opNode, "status") !== null;
  }
  if (opName === "updateMany") {
    const dataProp = findObjectProperty(opNode, "data");
    return dataProp ? nodeOrArrayHasStatus(dataProp.value) : false;
  }
  if (opName === "upsert") {
    const updateProp = findObjectProperty(opNode, "update");
    if (!updateProp) return false;
    if (
      updateProp.value.type === "ObjectExpression" &&
      findObjectProperty(updateProp.value, "data")
    ) {
      return nodeOrArrayHasStatus(
        findObjectProperty(updateProp.value, "data").value,
      );
    }
    return nodeOrArrayHasStatus(updateProp.value);
  }
  if (opName === "createMany") {
    const dataProp = findObjectProperty(opNode, "data");
    return dataProp ? nodeOrArrayHasStatus(dataProp.value) : false;
  }
  return false;
}

function nestedBookingWriteSetsStatus(relationValueNode) {
  if (!relationValueNode || relationValueNode.type !== "ObjectExpression") {
    return false;
  }
  for (const opName of ["update", "updateMany", "upsert", "createMany"]) {
    const opProp = findObjectProperty(relationValueNode, opName);
    if (opProp && nestedOpDataHasStatus(opProp.value, opName)) {
      return true;
    }
  }
  return false;
}

function findNestedBookingStatusViolation(node, visited = new Set()) {
  if (!node || visited.has(node)) return false;
  visited.add(node);

  if (node.type === "ArrayExpression") {
    return node.elements.some((el) =>
      findNestedBookingStatusViolation(el, visited),
    );
  }
  if (node.type !== "ObjectExpression") return false;

  for (const prop of node.properties) {
    if (prop.type !== "Property" || prop.computed) continue;
    const key = getPropertyName(prop.key);
    if (!key || NON_DATA_KEYS.has(key)) continue;

    if (BOOKING_RELATION_KEYS.has(key)) {
      if (nestedBookingWriteSetsStatus(prop.value)) {
        return true;
      }
    }
    if (findNestedBookingStatusViolation(prop.value, visited)) {
      return true;
    }
  }
  return false;
}

function checkTemplateOrLiteralText(context, node, text) {
  if (RAW_SQL_BOOKING_STATUS_UPDATE.test(text)) {
    context.report({
      node,
      messageId: "noDirectStatusSql",
    });
  }
}

/**
 * Custom ESLint rule forbidding direct updates to Booking.status outside
 * packages/booking-engine/src/state-machine.ts (Prisma update, updateMany,
 * upsert, createMany, nested relation writes, and raw SQL).
 *
 * IMPORTANT: This rule is a static lint aid only — dynamic property names,
 * variable indirection, or dynamically built SQL can bypass AST inspection.
 * PostgreSQL triggers (Booking_state_machine_guard, Booking_require_event_*,
 * and BookingEvent_booking_version_mutation_key) are the authoritative backstop.
 */
export const noDirectBookingStatusUpdateRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Lint aid disallowing direct Booking.status mutations outside packages/booking-engine/src/state-machine.ts (DB triggers are the authoritative backstop).",
    },
    schema: [],
    messages: {
      noDirectStatusPrisma:
        "Do not update or bulk-insert Booking.status directly; route all Booking status transitions through packages/booking-engine/src/state-machine.ts (DB triggers enforce this at runtime).",
      noDirectStatusNestedPrisma:
        "Do not mutate Booking.status via nested Prisma writes; route all Booking status transitions through packages/booking-engine/src/state-machine.ts (DB triggers enforce this at runtime).",
      noDirectStatusSql:
        "Do not update Booking.status via raw SQL outside packages/booking-engine/src/state-machine.ts (DB triggers enforce this at runtime).",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type !== "MemberExpression" ||
          callee.computed ||
          callee.property.type !== "Identifier"
        ) {
          return;
        }
        const methodName = callee.property.name;
        if (!PRISMA_WRITE_METHODS.has(methodName)) return;

        const firstArg = node.arguments[0];
        if (!firstArg || firstArg.type !== "ObjectExpression") return;

        const target = callee.object;
        const isBookingModel =
          (target.type === "MemberExpression" &&
            !target.computed &&
            target.property.type === "Identifier" &&
            target.property.name === "booking") ||
          (target.type === "Identifier" && target.name === "booking");

        if (isBookingModel) {
          if (
            methodName === "update" ||
            methodName === "updateMany" ||
            methodName === "updateManyAndReturn" ||
            methodName === "createMany" ||
            methodName === "createManyAndReturn"
          ) {
            const dataProp = findObjectProperty(firstArg, "data");
            if (dataProp && nodeOrArrayHasStatus(dataProp.value)) {
              context.report({ node, messageId: "noDirectStatusPrisma" });
              return;
            }
          } else if (methodName === "upsert") {
            const updateProp = findObjectProperty(firstArg, "update");
            if (updateProp && nodeOrArrayHasStatus(updateProp.value)) {
              context.report({ node, messageId: "noDirectStatusPrisma" });
              return;
            }
          }
        }

        // Check nested Booking relation writes on any Prisma model call.
        for (const payloadKey of ["data", "update", "create"]) {
          const payloadProp = findObjectProperty(firstArg, payloadKey);
          if (
            payloadProp &&
            findNestedBookingStatusViolation(payloadProp.value)
          ) {
            context.report({ node, messageId: "noDirectStatusNestedPrisma" });
            return;
          }
        }
      },
      TemplateLiteral(node) {
        const combined = node.quasis
          .map((quasi) => quasi.value.cooked ?? quasi.value.raw)
          .join(" $PARAM ");
        checkTemplateOrLiteralText(context, node, combined);
      },
      Literal(node) {
        if (typeof node.value === "string") {
          checkTemplateOrLiteralText(context, node, node.value);
        }
      },
    };
  },
};

export const tablrPlugin = {
  rules: {
    "no-direct-booking-status-update": noDirectBookingStatusUpdateRule,
  },
};
