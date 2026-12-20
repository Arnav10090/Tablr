const RAW_SQL_BOOKING_STATUS_UPDATE =
  /\bUPDATE\s+(?:public\.)?(?:"Booking"|booking)(?![\w"])\s+SET\b(?:(?!\bWHERE\b|\bRETURNING\b|;)[\s\S])*(?:"status"|(?<![\w"])status)\s*=/i;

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

function objectHasStatusProperty(objectExpression) {
  return findObjectProperty(objectExpression, "status") !== null;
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
 * packages/booking-engine/src/state-machine.ts (both Prisma calls and raw SQL).
 */
export const noDirectBookingStatusUpdateRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow updating Booking.status outside packages/booking-engine/src/state-machine.ts.",
    },
    schema: [],
    messages: {
      noDirectStatusPrisma:
        "Do not update Booking.status directly; route all Booking status transitions through packages/booking-engine/src/state-machine.ts.",
      noDirectStatusSql:
        "Do not update Booking.status via raw SQL outside packages/booking-engine/src/state-machine.ts.",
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
        if (
          methodName !== "update" &&
          methodName !== "updateMany" &&
          methodName !== "upsert"
        ) {
          return;
        }
        const target = callee.object;
        const isBookingModel =
          (target.type === "MemberExpression" &&
            !target.computed &&
            target.property.type === "Identifier" &&
            target.property.name === "booking") ||
          (target.type === "Identifier" && target.name === "booking");
        if (!isBookingModel) return;

        const firstArg = node.arguments[0];
        if (!firstArg || firstArg.type !== "ObjectExpression") return;

        const payloadKey = methodName === "upsert" ? "update" : "data";
        const payloadProp = findObjectProperty(firstArg, payloadKey);
        if (payloadProp && objectHasStatusProperty(payloadProp.value)) {
          context.report({
            node,
            messageId: "noDirectStatusPrisma",
          });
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
