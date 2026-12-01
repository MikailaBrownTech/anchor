import { UserPlus } from 'lucide-react';
import { requireStaff } from '@/server/session';
import { PageHead } from '../../ui';
import { AddPersonForm } from './form';

export const dynamic = 'force-dynamic';

export default async function NewPersonPage() {
  await requireStaff();
  return (
    <>
      <PageHead icon={UserPlus} title="Add a person" sub="Do not enter diagnoses, medications or clinical notes anywhere in this tool." />
      <div style={{ maxWidth: 720 }}>
        <AddPersonForm />
      </div>
    </>
  );
}
