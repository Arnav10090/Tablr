import type { NextConfig } from "next";
const nextConfig: NextConfig = {
  poweredByHeader: false,
  images: { localPatterns: [{ pathname: "/placeholders/**" }] },
};
export default nextConfig;
