import LoginForm from '@/components/LoginForm';
import { getDemoLoginPresets } from '@/lib/demo';

export const dynamic = 'force-dynamic';

export default function LoginPage() {
  const demoPresets = getDemoLoginPresets();
  return <LoginForm demoPresets={demoPresets} />;
}
