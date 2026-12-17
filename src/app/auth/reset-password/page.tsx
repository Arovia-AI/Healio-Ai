'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { AroviaLogo } from '@/components/ui/AroviaLogo';
import { PasswordSchema } from '@/lib/validation/schemas';

function ResetPasswordForm() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const { updatePassword } = useAuth();

    const [ready, setReady] = useState(false);
    const [checking, setChecking] = useState(true);
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');
    const [completed, setCompleted] = useState(false);

    useEffect(() => {
        let active = true;

        const initRecoverySession = async () => {
            try {
                const code = searchParams.get('code');
                const tokenHash = searchParams.get('token_hash');
                const otpType = searchParams.get('type');

                if (code) {
                    const { error: codeErr } = await supabase.auth.exchangeCodeForSession(code);
                    if (codeErr) throw codeErr;
                    if (active) setReady(true);
                    return;
                }

                if (tokenHash && otpType === 'recovery') {
                    const { error: otpErr } = await supabase.auth.verifyOtp({
                        token_hash: tokenHash,
                        type: 'recovery',
                    });
                    if (otpErr) throw otpErr;
                    if (active) setReady(true);
                    return;
                }

                const { data: { session } } = await supabase.auth.getSession();
                if (session && active) {
                    setReady(true);
                }
            } catch (err: unknown) {
                if (active) {
                    setError(err instanceof Error ? err.message : 'Recovery link is invalid or has expired.');
                }
            } finally {
                if (active) setChecking(false);
            }
        };

        const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
            if (!active) return;
            if (event === 'PASSWORD_RECOVERY' || (event === 'SIGNED_IN' && session)) {
                setReady(true);
                setChecking(false);
            }
        });

        initRecoverySession();

        return () => {
            active = false;
            subscription.unsubscribe();
        };
    }, [searchParams]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');

        const parsed = PasswordSchema.safeParse(password);
        if (!parsed.success) {
            setError(parsed.error.issues[0]?.message || 'Invalid password.');
            return;
        }

        if (password !== confirmPassword) {
            setError("Passwords don't match.");
            return;
        }

        setSubmitting(true);
        try {
            await updatePassword(parsed.data);
            setCompleted(true);
            await supabase.auth.signOut();
            router.replace('/login?message=password_updated');
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Failed to update password. Please request a new reset link.');
        } finally {
            setSubmitting(false);
        }
    };

    if (checking) {
        return (
            <div className="min-h-screen flex flex-col items-center justify-center bg-[#F7F6F2]">
                <AroviaLogo variant="icon" size={48} priority className="animate-pulse" />
                <p className="mt-3 text-xs text-[#6B6B6B]">Verifying recovery link...</p>
            </div>
        );
    }

    return (
        <div className="min-h-screen flex flex-col items-center justify-center bg-[#F7F6F2] py-10 px-4">
            <div className="w-full max-w-sm bg-white rounded-2xl shadow-lg shadow-[#1A1A2E]/8 p-8 border border-[#DAD7CF]">
                <div className="flex flex-col items-center text-center mb-6">
                    <div className="mb-4">
                        <AroviaLogo variant="icon" size={64} priority className="mx-auto" />
                    </div>
                    <h1
                        style={{ fontFamily: 'var(--font-dm-serif), serif', fontWeight: 400 }}
                        className="text-2xl text-[#1A1A2E] tracking-tight"
                    >
                        Set a new password
                    </h1>
                    <p className="text-[#6B6B6B] mt-1.5 text-sm">
                        Choose a strong password for your Arovia.AI account
                    </p>
                </div>

                {error && (
                    <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-3 py-2.5 rounded-lg text-xs">
                        {error}
                    </div>
                )}

                {completed ? (
                    <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-3 rounded-lg text-xs text-center space-y-2">
                        <p>Password updated! Redirecting you to login...</p>
                        <Link href="/login?message=password_updated" className="inline-block font-semibold text-[#0F6E56] hover:underline">
                            Go to Login
                        </Link>
                    </div>
                ) : !ready ? (
                    <div className="text-center space-y-4">
                        <p className="text-xs text-[#6B6B6B]">
                            This password reset link is missing or has expired. Request a new recovery link to continue.
                        </p>
                        <Link
                            href="/forgot-password"
                            className="inline-flex items-center justify-center w-full py-3 bg-[#1A1A2E] text-white rounded-full text-sm font-semibold hover:bg-[#0F6E56] transition-colors"
                        >
                            Request New Reset Link
                        </Link>
                        <Link href="/login" className="block text-xs font-semibold text-[#0F6E56] hover:underline">
                            Back to Login
                        </Link>
                    </div>
                ) : (
                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div className="space-y-1.5">
                            <label htmlFor="new-password" className="block text-sm font-medium text-slate-700">
                                New Password
                            </label>
                            <div className="relative">
                                <input
                                    id="new-password"
                                    type={showPassword ? 'text' : 'password'}
                                    required
                                    autoComplete="new-password"
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    className="w-full px-3 py-2.5 pr-14 bg-[#F7F6F2] border border-[#DAD7CF] rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F6E56]/20 focus:border-[#0F6E56] transition-all text-sm text-[#1A1A2E]"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPassword((prev) => !prev)}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-500 hover:text-slate-700"
                                >
                                    {showPassword ? 'Hide' : 'Show'}
                                </button>
                            </div>
                            <p className="text-[11px] text-[#6B6B6B]">
                                Minimum 8 characters with uppercase, lowercase, and a number.
                            </p>
                        </div>

                        <div className="space-y-1.5">
                            <label htmlFor="confirm-new-password" className="block text-sm font-medium text-slate-700">
                                Confirm New Password
                            </label>
                            <input
                                id="confirm-new-password"
                                type={showPassword ? 'text' : 'password'}
                                required
                                autoComplete="new-password"
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                className="w-full px-3 py-2.5 bg-[#F7F6F2] border border-[#DAD7CF] rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F6E56]/20 focus:border-[#0F6E56] transition-all text-sm text-[#1A1A2E]"
                            />
                        </div>

                        <button
                            type="submit"
                            disabled={submitting}
                            className="w-full py-3 bg-[#1A1A2E] text-white rounded-full text-sm font-semibold hover:bg-[#0F6E56] disabled:opacity-50 disabled:cursor-not-allowed transition-colors active:opacity-90"
                        >
                            {submitting ? 'Updating password...' : 'Update Password'}
                        </button>
                    </form>
                )}
            </div>
        </div>
    );
}

export default function ResetPasswordPage() {
    return (
        <Suspense
            fallback={
                <div className="min-h-screen flex flex-col items-center justify-center bg-[#F7F6F2]">
                    <AroviaLogo variant="icon" size={48} priority className="animate-pulse" />
                </div>
            }
        >
            <ResetPasswordForm />
        </Suspense>
    );
}
