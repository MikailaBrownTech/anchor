// Manage who may sign in as staff. Run with the database owner connection, from this computer only.
//   npm run staff -- list
//   npm run staff -- add <email> "<Name>" <case_manager|program_manager|admin> [organization text number]
//   npm run staff -- link
// First create the account in Supabase (Authentication > Users). Linking ties it to a staff record.
import 'dotenv/config';
import postgres from 'postgres';

const ROLES = ['case_manager', 'program_manager', 'admin'];

async function main() {
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('DIRECT_URL or DATABASE_URL is not set');
  const sql = postgres(url, { max: 1, prepare: false });
  try {
    const [command = 'list', ...args] = process.argv.slice(2);

    if (command === 'add') {
      const [email, name, role, orgNumber = '2165550100'] = args;
      if (!email || !name || !ROLES.includes(role)) throw new Error(`Usage: add <email> "<Name>" <${ROLES.join('|')}> [org number]`);
      const [org] = await sql`select id from orgs where sms_number = ${orgNumber}`;
      if (!org) throw new Error('No organization has that text number.');
      await sql`insert into staff (org_id, name, email, role) values (${org.id}, ${name}, ${email.toLowerCase()}, ${role})
                on conflict (email) do nothing`;
    } else if (command !== 'link' && command !== 'list') {
      throw new Error('Commands: list, add, link');
    }

    if (command === 'add' || command === 'link') {
      // Only confirmed Supabase accounts are linked, so an unverified sign-up cannot claim a staff record.
      const linked = await sql`
        update staff s set auth_user_id = u.id::text
        from auth.users u
        where s.auth_user_id is null and lower(u.email) = lower(s.email) and u.email_confirmed_at is not null
        returning s.email, u.created_at`;
      for (const r of linked) console.log(`Linked ${r.email} (account created ${new Date(r.created_at).toISOString().slice(0, 10)})`);
      if (!linked.length) console.log('Nothing new to link. Is the account created and confirmed in Supabase?');
    }

    const rows = await sql`select s.email, s.name, s.role, o.name as org, s.auth_user_id is not null as can_sign_in
                           from staff s join orgs o on o.id = s.org_id order by s.id`;
    console.table(rows.map((r) => ({ ...r })));
  } finally {
    await sql.end();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
