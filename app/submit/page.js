import { redirect } from 'next/navigation';
import SubmitForm from '@/components/SubmitForm';
import { getSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function SubmitPage() {
  const user = await getSession();
  if (!user) redirect('/login?next=/submit');
  if (user.role !== 'citizen') redirect('/dashboard');
  return <SubmitForm />;
}
