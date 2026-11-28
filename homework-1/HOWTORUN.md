# ▶️ How to Run the Application

## 1. Prerequisites

| Tool | Version | Check |
|---|---|---|
| **Node.js** | **22 or newer** (developed on 24) | `node --version` |
| npm | comes with Node.js | `npm --version` |
| Git | any | `git --version` |

Optional: the **REST Client** extension for VS Code (`humao.rest-client`), to send requests from [demo/sample-requests.http](demo/sample-requests.http).

## 2. Get the code

```bash
git clone <repository-url>
cd <repository-folder>/homework-1
```

## 3. Start the API

### Option A — demo script (recommended)

The script checks your Node.js version, installs dependencies on the first run, and starts the API with demo data from [demo/sample-data.json](demo/sample-data.json).

| OS | Command |
|---|---|
| macOS / Linux / Git Bash | `demo/run.sh` |
| Windows (cmd or PowerShell) | `demo\run.bat` |

Expected output:

```
Starting API on http://localhost:3000 with demo data (Ctrl+C to stop)
Seeded 11 transactions from demo/sample-data.json (1 failed by design)
Banking Transactions API listening on http://localhost:3000
```

The one failed transaction is a planned overdraft included in the demo data.

### Option B — npm

```bash
npm install
npm start               # empty store
```

To start with demo data:

| Shell | Command |
|---|---|
| bash | `SEED=true npm start` |
| PowerShell | `$env:SEED="true"; npm start` |
| cmd | `set "SEED=true" && npm start` |

For development with auto-restart on file changes: `npm run dev`.

### Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `SEED` | off | `true` → load `demo/sample-data.json` on startup |
| `RATE_LIMIT_MAX` | `100` | requests allowed per window per IP |
| `RATE_LIMIT_WINDOW_MS` | `60000` | rate-limit window, in milliseconds |

All numbers must be positive integers. Otherwise the server refuses to start and says which variable is wrong.

To use a custom port:

| Shell | Command |
|---|---|
| bash | `PORT=4000 demo/run.sh` |
| PowerShell | `$env:PORT="4000"; demo\run.bat` |
| cmd | `set "PORT=4000" && demo\run.bat` |

In cmd, keep the quotes: `set PORT=4000 && …` stores `"4000 "` with a trailing space, and the server rejects it.

## 4. Check that it works

```bash
curl http://localhost:3000/health
# {"status":"ok"}

curl http://localhost:3000/accounts/ACC-12345/balance
# {"accountId":"ACC-12345","balances":[{"currency":"EUR","amount":1000.51},{"currency":"USD","amount":4749.25}]}
```

On Windows PowerShell 5.1, type `curl.exe` instead of `curl`, because `curl` there is an alias for `Invoke-WebRequest`.

## 5. Send sample requests

| Way | How |
|---|---|
| **VS Code REST Client** | Open [demo/sample-requests.http](demo/sample-requests.http) and click **Send Request** above any request. Run them top to bottom, because later requests reuse ids from earlier ones. |
| **All at once, with checks** | With a freshly started demo server, run `node demo/run-requests.mjs`. It sends all 42 requests and prints a table of expected and actual statuses; the exit code is 0 when all match. |
| **curl** | The examples in [README.md](README.md#-api-examples) and the TASKS.md samples work as they are. |

### Try the rate limit (100 requests per minute per IP)

```bash
# bash
for i in $(seq 1 101); do curl -s -o /dev/null -w "%{http_code}\n" localhost:3000/health; done | sort | uniq -c
```

```powershell
# PowerShell 7
1..101 | % { (iwr http://localhost:3000/health -SkipHttpErrorCheck).StatusCode } | group -NoElement
```

On a fresh server you'll see 100 × `200` and 1 × `429`. The limit counts every request in the current one-minute window, so if you sent other requests just before, the 429 comes sooner.

## 6. Run the tests

```bash
npm test                # 238 tests, about 1 second
npm run test:coverage   # same, plus a line/branch/function coverage report
```

The tests don't need a running server. One end-to-end test starts its own server process on a random port.

## 7. Stop the server

Press **Ctrl+C** in the terminal where it is running. Data is kept in memory only, so it is gone after a restart.

## 🛠️ Troubleshooting

| Problem | Fix |
|---|---|
| `Node.js 22 or newer is required` | Install a current Node.js LTS from https://nodejs.org |
| `EADDRINUSE: address already in use :::3000` | Another program uses port 3000. Stop it, or start with a different `PORT` (see section 3). |
| `Environment variable PORT must be a positive integer, got "4000 "` | A trailing space from cmd. Use `set "PORT=4000"`. |
| `demo/run.sh: Permission denied` | Run `chmod +x demo/run.sh`, or start it with `bash demo/run.sh`. |
| `node demo/run-requests.mjs` reports mismatches | Its expected statuses assume a **fresh** demo server. Restart it with `demo/run.sh` or `demo\run.bat`, then run again. |
| `429 Too Many Requests` while testing by hand | Wait for the number of seconds in `Retry-After`, or start with a higher `RATE_LIMIT_MAX`. |
