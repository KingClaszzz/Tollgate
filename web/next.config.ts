import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

const config: NextConfig = {
  transpilePackages: ["@tollgate/core"],
  outputFileTracingRoot: root,
  turbopack: { root },
  outputFileTracingIncludes: { "/**": ["./content/**", "../deployments/**", "../contracts/src/**", "../docs/**", "./app/api/works/**"] },
};

export default config;
