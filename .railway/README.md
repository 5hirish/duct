# Railway settings for the API

`railway.ts` holds how Railway builds, migrates, starts and checks the API
(`duct-api`). It replaces `backend/railway.json`, which Railway stops reading
on 2027-01-01.

**Railway never reads this folder when it deploys.** A change here reaches
Railway only when someone applies it, once per environment:

```bash
cd .railway && npm ci && cd ..      # the SDK that evaluates railway.ts
railway config plan  --environment staging      # read-only: shows what would change
railway config apply --environment staging
railway config plan  --environment production
railway config apply --environment production
```

Read each plan before applying. It should never say "destroy": the file
declares only the API (`partial = "duct-api"`), so the database and its volume
are out of its reach, and variables stay managed in Railway.

The one rule `backend/tests/test_railway_config.py` holds here too: the start
and pre-deploy commands name `/app/.venv/bin/...`, never `poetry run`.
