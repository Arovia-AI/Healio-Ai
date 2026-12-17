import type { Metadata } from 'next';
import { AuthCard } from '@/components/auth/AuthCard';

export const metadata: Metadata = {
    title: 'Forgot Password',
    description: 'Request a password reset link for your Arovia.AI account.',
};

export default function ForgotPasswordPage() {
    return <AuthCard initialMode="forgot" />;
}
