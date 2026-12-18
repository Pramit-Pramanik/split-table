# Split Table

A group dinner has one bill, but not everyone ordered the same things. Split Table lets you add each item, select who shared it, and see who should repay whom. It calculates transfers; it never sends money.

## Try the pizza example

Three people share a ₹720 pizza and ₹90 delivery. Two of them also share ₹150 of milkshakes. Asha skipped the milkshakes, so her share of the bill is ₹270, not one-third of ₹960.

1. Load **Try a sample bill** and look at the selected people for each expense.
2. Add an expense and choose who paid. Use **Multiple payers** if people contributed to the same item; the amounts must add up to the total. Choose who shares the cost separately.
3. Choose **Save** to persist the bill. Reload to check persistence.

## Public demo build

Run `npm run build:demo` to build a static preview into `dist/public-demo`. It saves bills in the visitor’s browser, without making API requests or using the private database. Serve that folder over HTTPS to share the demo.

## Run it

**With Docker and Compose**: run `docker compose up --build`, then open http://127.0.0.1:3001. Compose starts an isolated development database and binds the app to localhost. Its example credentials are not for deployment.

**With Node 24 and MySQL 8.4**: create an empty MySQL database and an app user with permission to create its table and read/write it. Set `MYSQL_URL` to that database. The app initializes its schema on startup.

```powershell
npm ci
$env:MYSQL_URL = 'mysql://YOUR_USER:YOUR_URL_ENCODED_PASSWORD@127.0.0.1:3306/split_table'
npm run build
npm start
```

Open http://127.0.0.1:3001. For development, run `npm run dev:api` and `npm run dev` in separate terminals and open http://127.0.0.1:5173. The original browser-only prototype is preserved in Git history at ce673ec.

## How it works

- **React + TypeScript + Vite:** item entry, group selection, running balances, and suggested repayments.
- **Fastify:** validates changes and serves the compiled app. GET/PUT `/api/bill` read and update the saved bill. Version checks prevent stale tabs from overwriting a newer save.
- **MySQL:** a versioned bill document is saved in one atomic update. It is intentionally one shared bill per local installation, not a multi-user service.
- **Settlement:** no floating-point money arithmetic. The solver divides integer paise, rotates leftover paise across repeated equal groups, and offsets what each person paid against their share.

## Check and deliver

- `npm test`: settlement and HTTP validation. The real database test skips unless `MYSQL_TEST_URL` points to a dedicated test database ending in `_test`.
- `npm run test:mysql`: test persistence across connections and rejection of concurrent stale writes with `MYSQL_TEST_URL` configured.
- `npm run build`: typecheck and build the React and API production files.
- GitHub Actions checks tests, real MySQL, the Docker image, and Kubernetes rendering. Version tags publish the image to GHCR. [Kubernetes setup](k8s/README.md) is optional and requires a separate MySQL instance. No Kubernetes cluster is deployed by this repository.

This is a local portfolio demo with no sign-in or payment processing. Do not expose it to the internet as-is. No real expense data, credentials, or local databases belong in the repository.
