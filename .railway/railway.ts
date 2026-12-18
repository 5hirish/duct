// The API's deploy settings, moved here from backend/railway.json (deleted).
//
// Railway stops reading railway.json on 2027-01-01. That file was the only
// place the start command, the health check and the pre-deploy migration
// lived: the service settings in Railway have none of them, so without this
// file a deploy after the cutoff would start without migrating the database.
//
// Railway does not read this file when it deploys. It takes effect when it is
// applied: `railway config plan`, then `railway config apply`, once for each
// environment (`-e staging`, `-e production`). See .railway/README.md.
//
// `partial` keeps this file to the API alone: the Postgres service and its
// volume are not declared here, and a named partial never deletes what it
// does not own. Variables stay where they are, in Railway (`managed: false`).
import { defineRailway, github, project, service } from "railway/iac";

export const partial = "duct-api";

export default defineRailway((ctx) => {
  const prod = ctx.environment === "production";

  const ductApi = service("duct-api", {
    source: github("5hirish/duct", { branch: "main", checkSuites: true, rootDirectory: "/backend" }),
    build: {
      buildEnvironment: "V3",
      builder: "RAILPACK",
      // Deploy only when the API changes: the site and app deploy elsewhere.
      watchPatterns: [
        "backend/**/*.py",
        "backend/agents/**/*.md",
        "backend/pyproject.toml",
        "backend/poetry.lock",
        "backend/railpack.json",
      ],
    },
    // Migrations run before the new version takes traffic; a failing one
    // stops the deploy and the old version keeps serving.
    preDeploy: "/app/.venv/bin/python scripts/migrations.py upgrade head",
    start: "/app/.venv/bin/uvicorn server:app --host 0.0.0.0 --port $PORT --timeout-graceful-shutdown 30",
    // /health stays a 200 while the server answers (routes/health.py says why).
    healthcheck: "/health",
    healthcheckTimeout: 120,
    replicas: { "europe-west4-drams3a": 1 },
    deploy: {
      limitOverride: { containers: { cpu: 1, memoryBytes: 1073741824 } },
      // Staging sleeps when nobody calls it; production never does.
      ...(prod ? {} : { sleepApplication: true }),
    },
    domains: prod ? ["api.getduct.ai", "mcp.getduct.ai"] : ["api-staging.getduct.ai"],
    networking: { privateNetworkEndpoint: "duct" },
  });

  return project("duct", {
    variables: { managed: false },
    resources: [ductApi],
  });
});
