'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { AroviaLogo } from '@/components/ui/AroviaLogo';
import { EmailSchema, SignupSchema } from '@/lib/validation/schemas';

export type AuthMode = 'login' | 'signup' | 'forgot';

interface AuthCardProps {
    initialMode?: AuthMode;
}

function resolveInitialMode(paramMode: string | null, fallback: AuthMode): AuthMode {
    if (paramMode === 'signup') return 'signup';
    if (paramMode === 'forgot') return 'forgot';
    if (paramMode === 'login') return 'login';
    return fallback;
}

function AuthCardContent({ initialMode = 'login' }: AuthCardProps) {
    const router = useRouter();
    const searchParams = useSearchParams();
    const {
        signup,
        resendConfirmationEmail,
        requestPasswordReset,
        signInWithGoogle,
        user,
        loading: authLoading,
        role,
    } = useAuth();

    const modeParam = searchParams.get('mode');
    const urlError = searchParams.get('error');
    const urlMessage = searchParams.get('message');

    const [mode, setMode] = useState<AuthMode>(() => resolveInitialMode(modeParam, initialMode));
    const [fullName, setFullName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [loading, setLoading] = useState(false);
    const [googleLoading, setGoogleLoading] = useState(false);
    const [resendLoading, setResendLoading] = useState(false);
    const [error, setError] = useState(() => {
        if (urlError === 'auth_code_error') return 'Your authentication link is invalid or expired. Please try again.';
        if (urlError === 'recovery_link_expired') return 'Your password reset link has expired. Please request a new one.';
        return '';
    });
    const [successMessage, setSuccessMessage] = useState(() => {
        if (urlMessage === 'password_updated') return 'Your password has been updated. You can now log in with your new password.';
        return '';
    });
    const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState<string | null>(null);

    const rawRedirect = searchParams.get('redirectTo');
    const safeRedirect =
        rawRedirect && rawRedirect.startsWith('/') && !rawRedirect.startsWith('//')
            ? rawRedirect
            : null;

    useEffect(() => {
        if (!authLoading && user) {
            if (safeRedirect) {
                router.replace(safeRedirect);
            } else {
                const target = role === 'admin' ? '/admin' : role === 'doctor' ? '/doctor' : '/dashboard';
                router.replace(target);
            }
        }
    }, [authLoading, user, role, safeRedirect, router]);

    const switchMode = (nextMode: AuthMode) => {
        setMode(nextMode);
        setError('');
        setSuccessMessage('');
        setPendingConfirmationEmail(null);
    };

    const handleLogin = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError('');
        setSuccessMessage('');

        try {
            const parsedEmail = EmailSchema.safeParse(email);
            if (!parsedEmail.success) {
                setError(parsedEmail.error.issues[0]?.message || 'Please enter a valid email address');
                return;
            }

            const {
                data: { session },
                error: signInError,
            } = await supabase.auth.signInWithPassword({
                email: parsedEmail.data,
                password,
            });

            if (signInError) throw signInError;

            if (session) {
                if (safeRedirect) {
                    router.push(safeRedirect);
                    return;
                }

                let targetRoute = '/dashboard';
                try {
                    const profileQuery = supabase
                        .from('profiles')
                        .select('role')
                        .eq('id', session.user.id)
                        .maybeSingle();

                    const timeoutPromise = new Promise<{ data: null }>((resolve) =>
                        setTimeout(() => resolve({ data: null }), 2500)
                    );

                    const res = (await Promise.race([profileQuery, timeoutPromise])) as {
                        data?: { role?: string } | null;
                    } | null;
                    const resolvedRole = res?.data?.role || session.user.user_metadata?.role || 'patient';

                    if (resolvedRole === 'doctor') {
                        const doctorQuery = supabase
                            .from('doctors')
                            .select('is_profile_complete')
                            .eq('user_id', session.user.id)
                            .maybeSingle();

                        const docRes = (await Promise.race([doctorQuery, timeoutPromise])) as {
                            data?: { is_profile_complete?: boolean } | null;
                        } | null;
                        if (docRes?.data && !docRes.data.is_profile_complete) {
                            targetRoute = '/doctor/onboarding';
                        } else {
                            targetRoute = '/doctor';
                        }
                    } else if (resolvedRole === 'admin') {
                        targetRoute = '/admin';
                    }
                } catch {
                    targetRoute = '/dashboard';
                }

                router.push(targetRoute);
            }
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Failed to sign in';
            setError(message);
        } finally {
            setLoading(false);
        }
    };

    const handleSignup = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError('');
        setSuccessMessage('');

        const parsed = SignupSchema.safeParse({
            email,
            password,
            confirmPassword,
        });

        if (!parsed.success) {
            setError(parsed.error.issues[0]?.message || 'Please check your signup details.');
            setLoading(false);
            return;
        }

        try {
            const result = await signup(parsed.data.email, parsed.data.password, 'patient', fullName);
            if (result.requiresEmailConfirmation) {
                setPendingConfirmationEmail(parsed.data.email);
                setSuccessMessage(result.message);
            }
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Failed to create account. Please try again.';
            setError(message);
        } finally {
            setLoading(false);
        }
    };

    const handleForgotPassword = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError('');
        setSuccessMessage('');

        const parsedEmail = EmailSchema.safeParse(email);
        if (!parsedEmail.success) {
            setError(parsedEmail.error.issues[0]?.message || 'Please enter a valid email address.');
            setLoading(false);
            return;
        }

        try {
            const result = await requestPasswordReset(parsedEmail.data);
            setSuccessMessage(result.message);
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Failed to send password reset email.';
            setError(message);
        } finally {
            setLoading(false);
        }
    };

    const handleResendConfirmation = async () => {
        if (!pendingConfirmationEmail) return;
        setResendLoading(true);
        setError('');
        try {
            await resendConfirmationEmail(pendingConfirmationEmail);
            setSuccessMessage(`Confirmation link resent to ${pendingConfirmationEmail}. Please check your inbox and spam folder.`);
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Failed to resend confirmation email.';
            setError(message);
        } finally {
            setResendLoading(false);
        }
    };

    const handleGoogleAuth = async () => {
        setGoogleLoading(true);
        setError('');
        try {
            await signInWithGoogle('patient');
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Failed to continue with Google';
            setError(message);
            setGoogleLoading(false);
        }
    };

    if (authLoading || user) {
        return (
            <div className="min-h-screen flex flex-col items-center justify-center bg-[#F7F6F2]">
                <AroviaLogo variant="icon" size={48} priority className="animate-pulse" />
            </div>
        );
    }

    const heading =
        mode === 'signup'
            ? 'Create your account'
            : mode === 'forgot'
                ? 'Reset your password'
                : 'Welcome back';

    const subtitle =
        mode === 'signup'
            ? 'Join Arovia.AI to start your healthcare journey'
            : mode === 'forgot'
                ? 'Enter your email to receive a password recovery link'
                : 'Sign in to your Arovia.AI account';

    return (
        <div className="min-h-screen flex flex-col items-center justify-center bg-[#F7F6F2] py-10 px-4 overflow-y-auto">
            <div className="w-full max-w-sm bg-white rounded-2xl shadow-lg shadow-[#1A1A2E]/8 p-8 border border-[#DAD7CF]">
                <div className="flex flex-col items-center text-center mb-6">
                    <div className="mb-4">
                        <AroviaLogo variant="icon" size={64} priority className="mx-auto" />
                    </div>
                    <h1
                        style={{ fontFamily: 'var(--font-dm-serif), serif', fontWeight: 400 }}
                        className="text-2xl text-[#1A1A2E] tracking-tight"
                    >
                        {heading}
                    </h1>
                    <p className="text-[#6B6B6B] mt-1.5 text-sm">{subtitle}</p>
                </div>

                {mode !== 'forgot' && (
                    <div className="grid grid-cols-2 gap-1 p-1 bg-[#F7F6F2] rounded-xl border border-[#DAD7CF] mb-6" role="tablist">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={mode === 'login'}
                            onClick={() => switchMode('login')}
                            className={`py-2 text-xs font-semibold rounded-lg transition-all ${
                                mode === 'login'
                                    ? 'bg-white text-[#1A1A2E] shadow-sm'
                                    : 'text-[#6B6B6B] hover:text-[#1A1A2E]'
                            }`}
                        >
                            Login
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={mode === 'signup'}
                            onClick={() => switchMode('signup')}
                            className={`py-2 text-xs font-semibold rounded-lg transition-all ${
                                mode === 'signup'
                                    ? 'bg-white text-[#1A1A2E] shadow-sm'
                                    : 'text-[#6B6B6B] hover:text-[#1A1A2E]'
                            }`}
                        >
                            Sign Up
                        </button>
                    </div>
                )}

                {error && (
                    <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-3 py-2.5 rounded-lg text-xs flex items-start gap-2">
                        <svg className="w-4 h-4 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span>{error}</span>
                    </div>
                )}

                {successMessage && (
                    <div className="mb-4 bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-3 rounded-lg text-xs space-y-2">
                        <div className="flex items-start gap-2">
                            <svg className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                            </svg>
                            <span>{successMessage}</span>
                        </div>
                        {pendingConfirmationEmail && (
                            <div className="pt-1 flex items-center justify-between gap-2 border-t border-emerald-200/70">
                                <button
                                    type="button"
                                    onClick={handleResendConfirmation}
                                    disabled={resendLoading}
                                    className="text-[#0F6E56] font-semibold hover:underline disabled:opacity-50"
                                >
                                    {resendLoading ? 'Resending...' : 'Resend confirmation email'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => switchMode('login')}
                                    className="text-slate-600 font-medium hover:underline"
                                >
                                    Back to login
                                </button>
                            </div>
                        )}
                    </div>
                )}

                {mode === 'login' && (
                    <form onSubmit={handleLogin} className="space-y-4">
                        <div className="space-y-1.5">
                            <label htmlFor="email" className="block text-sm font-medium text-slate-700">
                                Email
                            </label>
                            <input
                                id="email"
                                type="email"
                                required
                                autoComplete="email"
                                placeholder="name@example.com"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                className="w-full px-3 py-2.5 bg-[#F7F6F2] border border-[#DAD7CF] rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F6E56]/20 focus:border-[#0F6E56] transition-all text-sm text-[#1A1A2E] placeholder:text-[#9CA3AF]"
                            />
                        </div>

                        <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                                <label htmlFor="password" className="block text-sm font-medium text-[#555555]">
                                    Password
                                </label>
                                <button
                                    type="button"
                                    onClick={() => switchMode('forgot')}
                                    className="text-xs font-medium text-[#0F6E56] hover:underline"
                                >
                                    Forgot password?
                                </button>
                            </div>
                            <div className="relative">
                                <input
                                    id="password"
                                    type={showPassword ? 'text' : 'password'}
                                    required
                                    autoComplete="current-password"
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
                        </div>

                        <button
                            type="submit"
                            disabled={loading}
                            className="w-full py-3 bg-[#1A1A2E] text-white rounded-full text-sm font-semibold hover:bg-[#0F6E56] disabled:opacity-50 disabled:cursor-not-allowed transition-colors active:opacity-90 mt-2"
                        >
                            {loading ? 'Signing in...' : 'Login'}
                        </button>
                    </form>
                )}

                {mode === 'signup' && !pendingConfirmationEmail && (
                    <form onSubmit={handleSignup} className="space-y-4">
                        <div className="space-y-1.5">
                            <label htmlFor="fullName" className="block text-sm font-medium text-slate-700">
                                Full Name
                            </label>
                            <input
                                id="fullName"
                                type="text"
                                autoComplete="name"
                                placeholder="Your full name"
                                value={fullName}
                                onChange={(e) => setFullName(e.target.value)}
                                className="w-full px-3 py-2.5 bg-[#F7F6F2] border border-[#DAD7CF] rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F6E56]/20 focus:border-[#0F6E56] transition-all text-sm text-[#1A1A2E] placeholder:text-[#9CA3AF]"
                            />
                        </div>

                        <div className="space-y-1.5">
                            <label htmlFor="signup-email" className="block text-sm font-medium text-slate-700">
                                Email
                            </label>
                            <input
                                id="signup-email"
                                type="email"
                                required
                                autoComplete="email"
                                placeholder="name@example.com"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                className="w-full px-3 py-2.5 bg-[#F7F6F2] border border-[#DAD7CF] rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F6E56]/20 focus:border-[#0F6E56] transition-all text-sm text-[#1A1A2E] placeholder:text-[#9CA3AF]"
                            />
                        </div>

                        <div className="space-y-1.5">
                            <label htmlFor="signup-password" className="block text-sm font-medium text-slate-700">
                                Password
                            </label>
                            <div className="relative">
                                <input
                                    id="signup-password"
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
                            <label htmlFor="confirmPassword" className="block text-sm font-medium text-slate-700">
                                Confirm Password
                            </label>
                            <input
                                id="confirmPassword"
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
                            disabled={loading}
                            className="w-full py-3 bg-[#1A1A2E] text-white rounded-full text-sm font-semibold hover:bg-[#0F6E56] disabled:opacity-50 disabled:cursor-not-allowed transition-colors active:opacity-90 mt-2"
                        >
                            {loading ? 'Creating account...' : 'Create Account'}
                        </button>
                    </form>
                )}

                {mode === 'forgot' && (
                    <form onSubmit={handleForgotPassword} className="space-y-4">
                        <div className="space-y-1.5">
                            <label htmlFor="forgot-email" className="block text-sm font-medium text-slate-700">
                                Email
                            </label>
                            <input
                                id="forgot-email"
                                type="email"
                                required
                                autoComplete="email"
                                placeholder="name@example.com"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                className="w-full px-3 py-2.5 bg-[#F7F6F2] border border-[#DAD7CF] rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F6E56]/20 focus:border-[#0F6E56] transition-all text-sm text-[#1A1A2E] placeholder:text-[#9CA3AF]"
                            />
                        </div>

                        <button
                            type="submit"
                            disabled={loading}
                            className="w-full py-3 bg-[#1A1A2E] text-white rounded-full text-sm font-semibold hover:bg-[#0F6E56] disabled:opacity-50 disabled:cursor-not-allowed transition-colors active:opacity-90"
                        >
                            {loading ? 'Sending reset link...' : 'Send Reset Link'}
                        </button>

                        <button
                            type="button"
                            onClick={() => switchMode('login')}
                            className="w-full text-center text-xs font-semibold text-[#0F6E56] hover:underline pt-1"
                        >
                            Back to Login
                        </button>
                    </form>
                )}

                {mode !== 'forgot' && (
                    <>
                        <div className="relative my-6">
                            <div className="absolute inset-0 flex items-center">
                                <div className="w-full border-t border-slate-200"></div>
                            </div>
                            <div className="relative flex justify-center text-xs">
                                <span className="px-3 bg-white text-slate-500 font-medium tracking-wide uppercase">
                                    Or continue with
                                </span>
                            </div>
                        </div>

                        <button
                            onClick={handleGoogleAuth}
                            type="button"
                            disabled={googleLoading}
                            className="w-full flex items-center justify-center gap-3 py-2.5 border border-slate-200 rounded-lg hover:bg-slate-50 hover:border-slate-300 transition-all bg-white text-slate-700 text-sm font-semibold shadow-sm disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                            {googleLoading ? (
                                <>
                                    <svg className="w-4 h-4 animate-spin text-slate-400" fill="none" viewBox="0 0 24 24">
                                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                    </svg>
                                    Connecting to Google...
                                </>
                            ) : (
                                <>
                                    <svg className="w-5 h-5" viewBox="0 0 24 24">
                                        <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
                                        <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                                        <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
                                        <path d="M12 4.63c1.61 0 3.06.56 4.21 1.64l3.15-3.15C17.45 1.09 14.97 0 12 0 7.7 0 3.99 2.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
                                    </svg>
                                    {mode === 'signup' ? 'Sign up with Google' : 'Sign in with Google'}
                                </>
                            )}
                        </button>

                        <p className="text-center text-xs text-slate-500 mt-5">
                            {mode === 'signup' ? (
                                <>
                                    Already have an account?{' '}
                                    <button
                                        type="button"
                                        onClick={() => switchMode('login')}
                                        className="text-teal-600 font-semibold hover:text-teal-700 hover:underline"
                                    >
                                        Login
                                    </button>
                                </>
                            ) : (
                                <>
                                    Don&apos;t have an account?{' '}
                                    <button
                                        type="button"
                                        onClick={() => switchMode('signup')}
                                        className="text-teal-600 font-semibold hover:text-teal-700 hover:underline"
                                    >
                                        Sign up
                                    </button>
                                </>
                            )}
                        </p>
                    </>
                )}

                <div className="mt-8 pt-4 border-t border-slate-100 flex flex-wrap justify-center gap-x-4 gap-y-2 text-[11px] text-slate-400">
                    <Link href="/privacy" className="hover:text-slate-600 transition-colors">
                        Privacy Policy
                    </Link>
                    <Link href="/terms" className="hover:text-slate-600 transition-colors">
                        Terms of Service
                    </Link>
                    <Link href="/medical-disclaimer" className="hover:text-slate-600 transition-colors">
                        Medical Disclaimer
                    </Link>
                </div>
            </div>
        </div>
    );
}

export function AuthCard({ initialMode = 'login' }: AuthCardProps) {
    return (
        <Suspense
            fallback={
                <div className="min-h-screen flex flex-col items-center justify-center bg-[#F7F6F2]">
                    <AroviaLogo variant="icon" size={48} priority className="animate-pulse" />
                </div>
            }
        >
            <AuthCardContent initialMode={initialMode} />
        </Suspense>
    );
}
