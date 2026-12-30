'use strict';

// Gives or takes away access to the admin page (docs/admin-page.md).
//
//   node scripts/set-admin.js someone@example.com
//   node scripts/set-admin.js someone@example.com --remove
//
// Uses your own Google login (`gcloud auth application-default login`), not a key file.
// The person has to have signed in on the admin page once, so that the account exists.

const admin = require('firebase-admin');

async function main() {
  const [email, option] = process.argv.slice(2);
  if (!email || !email.includes('@') || (option && option !== '--remove')) {
    throw new Error('Usage: node scripts/set-admin.js <email> [--remove]');
  }
  const remove = option === '--remove';
  admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'hobby-hut-dev' });
  const auth = admin.auth();

  const user = await auth.getUserByEmail(email);
  // Only a Google sign-in proves that this account belongs to the owner of the address.
  if (!remove && !user.providerData.some((provider) => provider.providerId === 'google.com')) {
    throw new Error(`${email} has not signed in with Google.`);
  }

  const claims = { ...user.customClaims };
  if (remove) {
    delete claims.admin;
  } else {
    claims.admin = true;
  }
  await auth.setCustomUserClaims(user.uid, claims);
  if (remove) {
    await auth.revokeRefreshTokens(user.uid);
  }
  console.log(
    remove
      ? `${email} is no longer an admin. A page that is already open can keep access for up to an hour.`
      : `${email} is now an admin. They need to reload the admin page.`,
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
