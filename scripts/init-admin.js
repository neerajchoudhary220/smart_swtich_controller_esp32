import { loadConfig } from '../src/config/index.js';
import { initializeDatabase } from '../src/database/db.js';
import { createUserRepository } from '../src/repositories/user.repository.js';
import { hashPassword } from '../src/utils/crypto.js';
import { nowUtcIso } from '../src/utils/time.js';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--username' && argv[i + 1]) {
      args.username = argv[i + 1];
      i += 1;
    } else if (arg === '--password' && argv[i + 1]) {
      args.password = argv[i + 1];
      i += 1;
    } else if (arg === '--update') {
      args.update = true;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig();

  const username = (args.username || config.admin.username || '').trim();
  const password = args.password || config.admin.password || '';

  if (!username || username.length < 3) {
    console.error('Error: Username must be at least 3 characters.');
    process.exit(1);
  }

  if (!password || password.length < 8 || password === 'replace-with-secure-password') {
    console.error(
      'Error: Provide a secure password (>= 8 chars) via ADMIN_PASSWORD in .env or --password <value>.'
    );
    process.exit(1);
  }

  const db = initializeDatabase(config.databasePath);
  try {
    const userRepo = createUserRepository(db);
    const existing = userRepo.findByUsername(username);
    const passwordHash = await hashPassword(password);
    const now = nowUtcIso();

    if (existing) {
      if (!args.update) {
        console.log(`Admin user "${username}" already exists. Pass --update to reset the password.`);
        return;
      }
      userRepo.updatePassword(existing.id, passwordHash, now);
      console.log(`Updated password for admin user "${username}".`);
    } else {
      userRepo.create({ username, passwordHash, now });
      console.log(`Created admin user "${username}".`);
    }
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error('Failed to initialize admin user:', err.message);
  process.exit(1);
});

