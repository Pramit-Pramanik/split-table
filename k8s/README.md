# Optional Kubernetes deployment

This example exposes Split Table through an internal ClusterIP Service. It deploys the React/Fastify image only; provision a separate MySQL 8.4 database reachable from the Pod and initialize the schema according to the app's README. Use a database user limited to the Split Table database and use TLS if supported by your hosting setup and app driver configuration. Store the database URL in a Kubernetes Secret named `split-table-db` with key `MYSQL_URL`, in the same namespace. Supply it through your approved secret manager or Kubernetes tooling; do not put real credentials in the repo. Confirm context and namespace before applying.

For local kind, after creating the secret and verifying network access to MySQL:

```sh
docker build -t split-table:local .
kind load docker-image split-table:local
kubectl apply -k k8s
kubectl rollout status deployment/split-table --timeout=120s
kubectl port-forward service/split-table 3001:3001
```

Open http://localhost:3001. For deployment to a shared cluster, reference a versioned GHCR image or immutable digest in an overlay and configure registry read access. Normal pushes and pull requests verify tests, MySQL integration, and container startup. Pushing a SemVer tag such as `v0.1.0` publishes a versioned image to GHCR after CI passes. CI never applies resources to a cluster. Use `docker compose up --build` for a complete one-command local database and app stack.
