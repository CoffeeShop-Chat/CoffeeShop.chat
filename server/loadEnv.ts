// Side-effecting module: load environment variables from .env BEFORE any other
// module (e.g. ./db) is evaluated. ESM hoists all `import` statements and runs
// them before the body of the importing module, so calling dotenv.config() in
// the body of index.ts would run too late. Importing this module first
// guarantees the env is populated before sibling imports are evaluated.
import dotenv from "dotenv";

dotenv.config();
