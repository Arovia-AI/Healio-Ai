"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Activity, ArrowRight } from "lucide-react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { formatFamilyHistory, resolveHealthPersona } from "@/lib/healthPersona";
import { PHASE_CONFIG } from "@/lib/phaseConfig";
import { PrakritiProfileCard } from "@/components/prakriti/PrakritiProfileCard";

export default function ProfilePage() {
    const { user } = useAuth();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const [localProfile, setLocalProfile] = useState<any>(null);

    // One-time session refresh on mount — ensures metadata is fresh when navigating directly to this page.
    // Kept in a separate effect with stable deps to avoid a re-render loop:
    //   refreshSession() → onAuthStateChange (TOKEN_REFRESHED) → setUser() → [user] dep changes → infinite.
    useEffect(() => {
        supabase.auth.refreshSession().catch((err) =>
            console.error("Profile: refresh session failed:", err)
        );
    }, []);

    useEffect(() => {
        if (!user) return;

        let cancelled = false;

        // 1. Pending onboarding blob (merged in resolveHealthPersona; server medical wins when authoritative)
        const pendingKey = `arovia_pending_profile_${user.id}`;
        const pending = localStorage.getItem(pendingKey);
        Promise.resolve().then(() => {
            if (cancelled) return;
            if (pending) {
                try {
                    const parsed = JSON.parse(pending);
                    setLocalProfile(parsed);
                } catch (e) {
                    console.error("Failed to parse pending profile:", e);
                }
            } else {
                setLocalProfile(null);
            }
        });

        return () => {
            cancelled = true;
        };
    }, [user]);

    const {
        metadata: rawMeta,
        medical,
        ayurvedic,
        isPersonaBuilt,
        age,
        gender,
        weight,
        height,
    } = resolveHealthPersona(user ?? null, localProfile);
    const metadata = rawMeta as {
        avatar_url?: string;
        full_name?: string;
        onboarding_completed?: boolean;
        ayurvedic_profile?: unknown;
    };
    const familyHistoryDisplay = formatFamilyHistory(medical.family_history);

    return (
        <div className="space-y-8 max-w-4xl pb-10">
            <div>
                <h1 className="text-2xl font-bold text-slate-900">Patient Profile</h1>
                <p className="text-slate-500">Manage your personal information and health context.</p>
            </div>

            {/* Header Card */}
            <Card>
                <CardContent className="p-6 flex flex-col md:flex-row items-center md:items-start gap-6 text-center md:text-left">
                    <Avatar className="h-24 w-24 border-4 border-slate-50">
                        <AvatarImage src={metadata.avatar_url ?? ""} />
                        <AvatarFallback className="text-2xl bg-teal-100 text-teal-700">
                            {(metadata.full_name || user?.email || "U").charAt(0).toUpperCase()}
                        </AvatarFallback>
                    </Avatar>
                    <div className="space-y-1 pt-2 flex-1">
                        <h2 className="text-2xl font-bold text-slate-900">{metadata.full_name || "User"}</h2>
                        <p className="text-slate-500">{user?.email}</p>
                        <div className="flex flex-wrap justify-center md:justify-start gap-2 mt-2">
                            <Badge variant="secondary" className="bg-teal-50 text-teal-700 hover:bg-teal-100">
                                Free Plan
                            </Badge>
                            {(metadata.onboarding_completed || isPersonaBuilt) && (
                                <Badge variant="outline" className="text-slate-600 border-slate-200">
                                    Profile Complete
                                </Badge>
                            )}
                            {isPersonaBuilt && (
                                <Badge className="bg-green-50 text-green-700 border-green-200 hover:bg-green-100">
                                    ✓ Persona Built
                                </Badge>
                            )}
                        </div>
                        {isPersonaBuilt && (
                            <div className="mt-3">
                                <Link href="/dashboard/assessment/prakriti">
                                    <Button size="sm" variant="outline" className="border-teal-200 text-teal-700 hover:bg-teal-50">
                                        Edit Your Persona
                                    </Button>
                                </Link>
                            </div>
                        )}
                    </div>
                </CardContent>
            </Card>

            {/* --- AYURVEDIC PROFILE SECTION (Phase 2: showDoshaWidgets) --- */}
            {PHASE_CONFIG.showDoshaWidgets && (
                <div className="space-y-3">
                    <PrakritiProfileCard
                        profile={ayurvedic}
                        canRefine={PHASE_CONFIG.showPrakritiAssessment}
                    />
                    <Link
                        href="/dashboard/health-sync"
                        className="flex min-h-11 items-center gap-2 rounded-lg px-1 text-sm text-slate-600 hover:text-teal-700 transition-colors"
                    >
                        <Activity className="h-4 w-4 shrink-0 text-orange-500" />
                        <span>See your current balance (Vikriti) in Health Sync</span>
                        <ArrowRight className="h-4 w-4 shrink-0" />
                    </Link>
                </div>
            )}

            <div className="grid md:grid-cols-2 gap-6">
                {/* Personal Info */}
                <Card>
                    <CardHeader>
                        <CardTitle>Personal Information</CardTitle>
                        <CardDescription>Basic details about you.</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label>Age</Label>
                                <div className="p-2 bg-slate-50 rounded-md text-slate-900 border border-slate-100">
                                    {age != null && age !== "" ? String(age) : "Not set"}
                                </div>
                            </div>
                            <div className="space-y-2">
                                <Label>Gender</Label>
                                <div className="p-2 bg-slate-50 rounded-md text-slate-900 border border-slate-100 capitalize">
                                    {gender || "Not set"}
                                </div>
                            </div>
                            <div className="space-y-2">
                                <Label>Height</Label>
                                <div className="p-2 bg-slate-50 rounded-md text-slate-900 border border-slate-100">
                                    {height != null && height !== "" ? `${height} cm` : "Not set"}
                                </div>
                            </div>
                            <div className="space-y-2">
                                <Label>Weight</Label>
                                <div className="p-2 bg-slate-50 rounded-md text-slate-900 border border-slate-100">
                                    {weight != null && weight !== "" ? `${weight} kg` : "Not set"}
                                </div>
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {/* Medical Context */}
                <Card>
                    <CardHeader>
                        <CardTitle>Medical Context</CardTitle>
                        <CardDescription>Important health factors for diagnosis.</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-2">
                            <Label>Chronic Conditions</Label>
                            <div className="flex flex-wrap gap-2">
                                {medical.conditions && medical.conditions.length > 0 ? (
                                    medical.conditions.map((c: string) => (
                                        <Badge key={c} variant="outline">{c}</Badge>
                                    ))
                                ) : (
                                    <span className="text-sm text-slate-400">None listed</span>
                                )}
                            </div>
                        </div>
                        <div className="space-y-2">
                            <Label>Family history</Label>
                            <div className="p-2 bg-slate-50 rounded-md text-slate-900 border border-slate-100 text-sm">
                                {familyHistoryDisplay ?? "None listed"}
                            </div>
                        </div>
                        <div className="space-y-2">
                            <Label>Allergies</Label>
                            <div className="p-2 bg-slate-50 rounded-md text-slate-900 border border-slate-100 text-sm">
                                {medical.allergies || "None listed"}
                            </div>
                        </div>
                        <div className="space-y-2">
                            <Label>Habits &amp; Lifestyle</Label>
                            <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-slate-600">
                                <div>Smoking: <span className="font-medium text-slate-900 capitalize">{medical.smoking || "Unknown"}</span></div>
                                <div>•</div>
                                <div>Alcohol: <span className="font-medium text-slate-900 capitalize">{medical.alcohol || "Unknown"}</span></div>
                                {medical.activityLevel && (
                                    <>
                                        <div>•</div>
                                        <div>Activity: <span className="font-medium text-slate-900 capitalize">{medical.activityLevel}</span></div>
                                    </>
                                )}
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label>Current Medications</Label>
                            {medical.medicationList && medical.medicationList.length > 0 ? (
                                <div className="flex flex-col gap-1.5">
                                    {medical.medicationList.map((m, i) => (
                                        <div key={i} className="flex items-center gap-2 flex-wrap">
                                            <span className="text-sm text-slate-800 font-medium">{m.name}</span>
                                            <Badge variant="outline" className="text-xs capitalize text-slate-500 border-slate-200">{m.type}</Badge>
                                            {m.duration && (
                                                <Badge variant="outline" className="text-xs text-teal-600 border-teal-200 bg-teal-50">{m.duration}</Badge>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <div className="p-2 bg-slate-50 rounded-md text-slate-900 border border-slate-100 text-sm">
                                    {medical.medications || "None listed"}
                                </div>
                            )}
                        </div>

                        {(medical.pregnant || medical.isPregnant || medical.kidney_liver_disease || medical.hasKidneyLiverDisease || medical.recent_surgery) && (
                            <div className="space-y-2">
                                <Label>Safety Flags & History</Label>
                                <div className="flex flex-wrap gap-2">
                                    {(medical.pregnant || medical.isPregnant) && (
                                        <Badge variant="destructive" className="bg-amber-100 text-amber-800 hover:bg-amber-200 border-amber-200">
                                            Pregnant
                                        </Badge>
                                    )}
                                    {(medical.kidney_liver_disease || medical.hasKidneyLiverDisease) && (
                                        <Badge variant="destructive" className="bg-red-100 text-red-800 hover:bg-red-200 border-red-200">
                                            Kidney/Liver Disease
                                        </Badge>
                                    )}
                                    {medical.recent_surgery && (
                                        <Badge variant="secondary" className="bg-slate-100 text-slate-700 border-slate-200">
                                            Recent Surgery
                                        </Badge>
                                    )}
                                </div>
                            </div>
                        )}
                    </CardContent>
                </Card>
            </div>
        </div>
    );
}
