import { execSync } from 'child_process';
import readline from 'readline';
import fs from 'fs';
import path from 'path';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

const question = (query) => new Promise((resolve) => rl.question(query, resolve));

function logBanner() {
  console.log('\x1b[36m%s\x1b[0m', '==========================================================');
  console.log('\x1b[36m%s\x1b[0m', '    🪐 SIERRA ESTATES 2027 PRODUCTION SETUP & DEPLOY ENGINE');
  console.log('\x1b[36m%s\x1b[0m', '==========================================================');
  console.log('');
}

async function run() {
  logBanner();

  try {
    // 1. Check Supabase Connectivity
    console.log('\x1b[33m%s\x1b[0m', '[1/4] Verifying Authoritative Supabase Credentials & Backend Policy...');
    try {
      execSync('node scripts/check-backend-policy.mjs', { stdio: 'inherit' });
      console.log('✅ Supabase backend policy verified.');
    } catch {
      console.error('❌ Supabase backend check failed. Please ensure NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set.');
      rl.close();
      return;
    }

    const deploySchema = await question('❓ Apply/migrate Supabase master schema and RLS policies (node scripts/apply-supabase-schema.mjs)? (y/n): ');
    if (deploySchema.toLowerCase() === 'y') {
      console.log('🚀 Running Supabase schema deployment...');
      try {
        execSync('node scripts/apply-supabase-schema.mjs', { stdio: 'inherit' });
        console.log('✅ Supabase schema and policies applied successfully.');
      } catch (err) {
        console.error('❌ Failed to apply Supabase schema:', err.message);
      }
    }

    // 2. Cloudflare-managed environment setup
    console.log('\x1b[33m%s\x1b[0m', '\n[2/4] Cloudflare Environment Secrets');
    console.log('ℹ️ Configure runtime secrets in GitHub Actions and the Cloudflare Worker dashboard.');

    // 3. Bootstrapping Admin User account
    console.log('\x1b[33m%s\x1b[0m', '\n[3/4] Bootstrapping Initial Admin User...');
    const bootstrapUser = await question('❓ Would you like to bootstrap the first Admin user account? (y/n): ');
    
    if (bootstrapUser.toLowerCase() === 'y') {
      const email = await question('Email address for the Admin user: ');
      const password = await question('Password (min 6 characters): ');
      const displayName = await question('Display Name: ');
      const cronSecret = await question('CRON_SECRET (defined in your env): ');
      const appUrl = await question('Target App URL (default: http://localhost:3000): ') || 'http://localhost:3000';

      console.log('📡 Dispatching admin bootstrap payload...');
      try {
        const response = await fetch(`${appUrl.replace(/\/$/, '')}/api/seed/admin-setup`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${cronSecret}`
          },
          body: JSON.stringify({ email, password, displayName })
        });

        const data = await response.json();
        if (response.ok && data.success) {
          console.log('\x1b[32m%s\x1b[0m', `✅ Admin User bootstrapped successfully! UID: ${data.uid}`);
        } else {
          console.error(`❌ Bootstrapping failed: ${data.error || response.statusText}`);
        }
      } catch (err) {
        console.error('❌ Failed to connect to the Admin setup API route. Ensure your dev/production server is running first.', err.message);
      }
    }

    // 4. Verification Gate
    console.log('\x1b[33m%s\x1b[0m', '\n[4/4] Verifying Build Quality & Test Integrity...');
    const verifyBuild = await question('❓ Run full build and test checks now? (y/n): ');
    if (verifyBuild.toLowerCase() === 'y') {
      console.log('Running test suite and type-checks...');
      try {
        execSync('pnpm validate', { stdio: 'inherit' });
        console.log('\x1b[32m%s\x1b[0m', '✅ All tests passed! Production build is green.');
      } catch {
        console.error('❌ Build validation checks failed. Please fix syntax or type errors before deploying.');
      }
    }

  } catch (err) {
    console.error('Unexpected error during setup:', err);
  } finally {
    rl.close();
    console.log('\n\x1b[36m%s\x1b[0m', '==========================================================');
    console.log('\x1b[36m%s\x1b[0m', ' 🎉 SETUP ENGINE OPERATIONS COMPLETED.');
    console.log('\x1b[36m%s\x1b[0m', '==========================================================');
  }
}

run();
