"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import { UserRole, getUserRole, getDashboardRoute } from "@/lib/rbac";

// Profile types matching Supabase schema
export interface Profile {
    id: string;
    email: string | null;
    role: string;
    full_name: string | null;
    phone: string | null;
    subscription_plan?: 'free' | 'plus' | 'pro' | null;
    credits_balance?: number | null;
    credits_plan?: 'free' | 'plus' | 'pro' | null;
    monthly_chat_count?: number | null;
    chat_count_reset_at?: string | null;
    stripe_customer_id?: string | null;
    created_at: string;
    updated_at: string;
}

export interface DoctorProfile {
    id: string;
    user_id: string;
    specialization: string | null;
    license_number: string | null;
    experience_years: number | null;
    bio: string | null;
    consultation_fee: number | null;
    verification_status: string;
    verified: boolean;
    verified_at: string | null;
    verified_by: string | null;
    rejection_reason: string | null;
    created_at: string;
    updated_at: string;
}

export interface SignupResult {
    requiresEmailConfirmation: boolean;
    message: string;
}

interface AuthContextType {
    user: User | null;
    loading: boolean;
    role: UserRole;
    profile: Profile | null;
    doctorProfile: DoctorProfile | null;
    updateProfile: (updates: Partial<Profile>) => Promise<void>;
    updateDoctorProfile: (updates: Partial<DoctorProfile>) => Promise<void>;
    updateUserMetadata: (data: Record<string, unknown>) => Promise<void>;
    signup: (email: string, password: string, role?: UserRole, fullName?: string) => Promise<SignupResult>;
    resendConfirmationEmail: (email: string) => Promise<void>;
    requestPasswordReset: (email: string) => Promise<{ message: string }>;
    updatePassword: (newPassword: string) => Promise<void>;
    signInWithMagicLink: (email: string, role?: UserRole) => Promise<{ success: boolean; message: string }>;
    signInWithGoogle: (role?: UserRole) => Promise<void>;
    login: (email: string, password: string) => Promise<void>;
    logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

// Utility to clear ALL user-specific data from storage
// This prevents data leakage between accounts
const clearAllUserData = () => {
    // Clear all arovia and settings localStorage items (both generic and user-specific patterns)
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && (key.startsWith('arovia_') || key.startsWith('settings_'))) {
            keysToRemove.push(key);
        }
    }
    keysToRemove.forEach(key => localStorage.removeItem(key));

    // Also clear known non-prefixed keys
    localStorage.removeItem('paywall_dismissed_at');

    // Clear all arovia sessionStorage items
    const sessionKeysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
        const key = sessionStorage.key(i);
        if (key && key.startsWith('arovia_')) {
            sessionKeysToRemove.push(key);
        }
    }
    sessionKeysToRemove.forEach(key => sessionStorage.removeItem(key));
};

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
    const [user, setUser] = useState<User | null>(null);
    const [loading, setLoading] = useState(true);
    const [profile, setProfile] = useState<Profile | null>(null);
    const [doctorProfile, setDoctorProfile] = useState<DoctorProfile | null>(null);
    const previousUserIdRef = useRef<string | null>(null);
    const router = useRouter();

    // Derive role from user
    const role = getUserRole(user);

    // Fetch profile (and optionally doctor profile) from Supabase.
    // maybeDoctor=true runs both queries in parallel so doctors save one round-trip.
    const fetchProfile = async (userId: string, maybeDoctor = false) => {
        try {
            if (maybeDoctor) {
                // Run profile + doctor in parallel — safe because we always need both for doctors
                const [profileRes, doctorRes] = await Promise.all([
                    supabase.from('profiles').select('*').eq('id', userId).single(),
                    supabase.from('doctors').select('*').eq('user_id', userId).single(),
                ]);

                if (profileRes.error) {
                    if (profileRes.error.code === 'PGRST116') {
                        const { data: ensured, error: ensureErr } = await supabase.rpc('ensure_user_profile');
                        if (ensureErr) throw ensureErr;
                        setProfile((ensured as Profile) ?? null);
                    } else {
                        throw profileRes.error;
                    }
                } else {
                    setProfile(profileRes.data);
                }

                // Only commit doctor profile if it actually exists
                if (!doctorRes.error || doctorRes.error.code === 'PGRST116') {
                    setDoctorProfile(doctorRes.data ?? null);
                } else {
                    console.error('Error fetching doctor profile:', doctorRes.error);
                }
            } else {
                // Standard path: fetch profile first, then doctor only if role demands it
                const { data: profileData, error: profileError } = await supabase
                    .from('profiles').select('*').eq('id', userId).single();

                let resolvedProfile = profileData;
                if (profileError) {
                    if (profileError.code === 'PGRST116') {
                        const { data: ensured, error: ensureErr } = await supabase.rpc('ensure_user_profile');
                        if (ensureErr) throw ensureErr;
                        resolvedProfile = ensured as Profile;
                    } else {
                        throw profileError;
                    }
                }
                setProfile(resolvedProfile);

                if (resolvedProfile?.role === 'doctor') {
                    const { data: doctorData, error: doctorError } = await supabase
                        .from('doctors').select('*').eq('user_id', userId).single();

                    if (doctorError && doctorError.code !== 'PGRST116') {
                        console.error('Error fetching doctor profile:', doctorError);
                    }
                    setDoctorProfile(doctorData);
                }
            }
        } catch (error) {
            console.error('Error fetching profile:', error);
        }
    };

    useEffect(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let profileSubscription: any = null;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let doctorSubscription: any = null;

        const setupRealtimeSubscriptions = (sessionUser: User) => {
            if (profileSubscription) {
                supabase.removeChannel(profileSubscription);
            }
            if (doctorSubscription) {
                supabase.removeChannel(doctorSubscription);
            }

            profileSubscription = supabase
                .channel('profile_changes')
                .on('postgres_changes', {
                    event: '*',
                    schema: 'public',
                    table: 'profiles',
                    filter: `id=eq.${sessionUser.id}`
                }, (payload) => {
                    if (payload.new) {
                        setProfile(payload.new as Profile);
                    }
                })
                .subscribe();

            if (sessionUser.user_metadata?.role === 'doctor') {
                doctorSubscription = supabase
                    .channel('doctor_profile_changes')
                    .on('postgres_changes', {
                        event: '*',
                        schema: 'public',
                        table: 'doctors',
                        filter: `user_id=eq.${sessionUser.id}`
                    }, (payload) => {
                        if (payload.new) {
                            setDoctorProfile(payload.new as DoctorProfile);
                        }
                    })
                    .subscribe();
            }
        };

        // Initialize session: try getUser first for active validation, falling back to getSession
        supabase.auth.getUser().then(({ data: { user: currentUser } }) => {
            if (currentUser) {
                setUser(currentUser);
                previousUserIdRef.current = currentUser.id;
                const isDoctor = currentUser.user_metadata?.role === 'doctor';
                fetchProfile(currentUser.id, isDoctor);
                setupRealtimeSubscriptions(currentUser);
                setLoading(false);
            } else {
                supabase.auth.getSession().then(({ data: { session } }) => {
                    setUser(session?.user ?? null);
                    previousUserIdRef.current = session?.user?.id ?? null;
                    if (session?.user) {
                        const isDoctor = session.user.user_metadata?.role === 'doctor';
                        fetchProfile(session.user.id, isDoctor);
                        setupRealtimeSubscriptions(session.user);
                    }
                    setLoading(false);
                });
            }
        }).catch(() => {
            supabase.auth.getSession().then(({ data: { session } }) => {
                setUser(session?.user ?? null);
                previousUserIdRef.current = session?.user?.id ?? null;
                setLoading(false);
            });
        });

        // Listen for auth changes (token refresh, sign in, sign out)
        const {
            data: { subscription: authSubscription },
        } = supabase.auth.onAuthStateChange((_event, session) => {
            const newUserId = session?.user?.id ?? null;
            const prevId = previousUserIdRef.current;

            if (newUserId && prevId && newUserId !== prevId) {
                clearAllUserData();
            }

            if (!newUserId && prevId) {
                clearAllUserData();
            }

            previousUserIdRef.current = newUserId;
            setUser(session?.user ?? null);

            if (session?.user) {
                const isDoctor = session.user.user_metadata?.role === 'doctor';
                fetchProfile(session.user.id, isDoctor);
                setupRealtimeSubscriptions(session.user);
            } else {
                setProfile(null);
                setDoctorProfile(null);
            }
            setLoading(false);
        });

        return () => {
            authSubscription.unsubscribe();
            if (profileSubscription) {
                supabase.removeChannel(profileSubscription);
            }
            if (doctorSubscription) {
                supabase.removeChannel(doctorSubscription);
            }
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const signup = async (
        email: string,
        password: string,
        signupRole: UserRole = 'patient',
        fullName?: string
    ): Promise<SignupResult> => {
        const safeRole: UserRole = signupRole === 'doctor' ? 'doctor' : 'patient';
        const trimmedName = fullName?.trim();
        const normalizedEmail = email.trim().toLowerCase();

        const { data, error } = await supabase.auth.signUp({
            email: normalizedEmail,
            password,
            options: {
                emailRedirectTo: `${window.location.origin}/auth/callback`,
                data: {
                    role: safeRole,
                    ...(trimmedName ? { full_name: trimmedName } : {}),
                },
            },
        });
        if (error) throw error;

        // Supabase returns empty identities without an error when email confirmation
        // is enabled and the email is already registered.
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
            throw new Error('An account with this email already exists. Please log in or reset your password.');
        }

        if (data.session) {
            if (safeRole === 'doctor') {
                router.push("/doctor/onboarding");
            } else {
                router.push("/dashboard");
            }
            return {
                requiresEmailConfirmation: false,
                message: 'Account created! Redirecting to your dashboard...',
            };
        }

        return {
            requiresEmailConfirmation: true,
            message: `We sent a confirmation link to ${normalizedEmail}. Please verify your email to activate your account.`,
        };
    };

    const resendConfirmationEmail = async (email: string) => {
        const { error } = await supabase.auth.resend({
            type: 'signup',
            email: email.trim().toLowerCase(),
            options: {
                emailRedirectTo: `${window.location.origin}/auth/callback`,
            },
        });
        if (error) throw error;
    };

    const requestPasswordReset = async (email: string): Promise<{ message: string }> => {
        const normalizedEmail = email.trim().toLowerCase();
        const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
            redirectTo: `${window.location.origin}/auth/callback?next=/auth/reset-password`,
        });
        if (error) throw error;

        return {
            message: `If an account exists for ${normalizedEmail}, a password reset link has been sent to your inbox.`,
        };
    };

    const updatePassword = async (newPassword: string) => {
        const { error } = await supabase.auth.updateUser({ password: newPassword });
        if (error) throw error;
    };

    const signInWithMagicLink = async (email: string, signupRole: UserRole = 'patient') => {
        try {
            const { error } = await supabase.auth.signInWithOtp({
                email,
                options: {
                    emailRedirectTo: `${window.location.origin}/auth/callback`,
                    data: {
                        role: signupRole,
                    },
                },
            });

            if (error) throw error;

            return {
                success: true,
                message: 'Check your email for the magic link to sign in!'
            };
        } catch (error) {
            console.error('Magic link error:', error);
            return {
                success: false,
                message: error instanceof Error ? error.message : 'Failed to send magic link'
            };
        }
    };

    const signInWithGoogle = async (_signupRole: UserRole = 'patient') => {
        // Add a 30 second timeout to prevent indefinite hanging (allows time for Supabase cold starts)
        const timeoutPromise = new Promise((_, reject) => 
            setTimeout(() => reject(new Error('Connection timed out. If Supabase is waking up from sleep, this can take up to 60 seconds.')), 30000)
        );

        const authPromise = supabase.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: `${window.location.origin}/auth/callback`,
                queryParams: {
                    access_type: 'offline',
                    prompt: 'select_account',
                },
                skipBrowserRedirect: true,
            },
        });

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await Promise.race([authPromise, timeoutPromise]) as any;
        
        if (error) throw error;
        
        if (data?.url) {
            window.location.href = data.url;
            // Wait a bit to allow redirect to happen before resolving
            await new Promise(resolve => setTimeout(resolve, 2000));
        } else {
            throw new Error("Failed to initialize Google login. Please try again.");
        }
    };

    const login = async (email: string, password: string) => {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;

        // User is already in data.session — no need for a second getUser() call
        const loggedInUser = data.session?.user;
        if (!loggedInUser) throw new Error('Login succeeded but no session returned');

        // Fetch DB role and profile in parallel — the JWT role is a hint only
        const isDoctor = loggedInUser.user_metadata?.role === 'doctor';
        const [{ data: profileData }] = await Promise.all([
            supabase.from('profiles').select('role').eq('id', loggedInUser.id).single(),
            // Warm the profile cache in parallel (don't await result separately)
            fetchProfile(loggedInUser.id, isDoctor),
        ]);

        const userRole = profileData?.role || loggedInUser.user_metadata?.role || 'patient';

        if (userRole === 'admin') {
            router.push('/admin');
        } else if (userRole === 'doctor') {
            router.push('/doctor');
        } else {
            router.push('/dashboard');
        }
    };

    // Update profile data
    const updateProfile = async (updates: Partial<Profile>) => {
        if (!user) throw new Error('No user logged in');

        const { error } = await supabase
            .from('profiles')
            .update(updates)
            .eq('id', user.id);

        if (error) throw error;

        // Optimistic update
        setProfile(prev => prev ? { ...prev, ...updates } : null);
    };

    // Update Supabase auth user_metadata and immediately sync local user state
    const updateUserMetadata = async (data: Record<string, unknown>) => {
        if (!user) throw new Error('No user logged in');
        const { data: updated, error } = await supabase.auth.updateUser({ data });
        if (error) throw error;
        if (updated.user) setUser(updated.user);
    };

    // Update doctor profile data
    const updateDoctorProfile = async (updates: Partial<DoctorProfile>) => {
        if (!user) throw new Error('No user logged in');

        const { error } = await supabase
            .from('doctors')
            .update(updates)
            .eq('user_id', user.id);

        if (error) throw error;

        // Optimistic update
        setDoctorProfile(prev => prev ? { ...prev, ...updates } : null);
    };

    const logout = async () => {
        const { error } = await supabase.auth.signOut();
        if (error) console.error("Error signing out", error);

        // Clear ALL application data to prevent leakage between users
        clearAllUserData();

        router.push("/");
    };

    return (
        <AuthContext.Provider value={{
            user,
            loading,
            role,
            profile,
            doctorProfile,
            updateProfile,
            updateDoctorProfile,
            updateUserMetadata,
            signup,
            resendConfirmationEmail,
            requestPasswordReset,
            updatePassword,
            signInWithMagicLink,
            signInWithGoogle,
            login,
            logout
        }}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => useContext(AuthContext);

/**
 * Hook to require a specific role, redirects if not authorized
 */
export const useRequireRole = (requiredRole: UserRole) => {
    const { user, loading, role } = useAuth();
    const router = useRouter();

    useEffect(() => {
        if (!loading && user) {
            if (role !== requiredRole && role !== 'admin') {
                // Redirect to appropriate dashboard
                router.push(getDashboardRoute(role));
            }
        } else if (!loading && !user) {
            router.push('/login');
        }
    }, [loading, user, role, requiredRole, router]);

    return { user, loading, role, isAuthorized: role === requiredRole || role === 'admin' };
};
