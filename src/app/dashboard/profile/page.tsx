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
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import { Leaf, Flame, Droplets, Activity, AlertTriangle, ArrowRight } from "lucide-react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { formatFamilyHistory, resolveHealthPersona } from "@/lib/healthPersona";
import { getDefiningTraits } from "@/lib/ayurveda/prakriti/ayurvedicProfile";

export default function ProfilePage() {
    const { user } = useAuth();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const [localProfile, setLocalProfile] = useState<any>(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const [latestConsultation, setLatestConsultation] = useState<any>(null);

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

        // 2. Get Vikriti (Latest Consultation)
        const fetchHistory = async () => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            let consultations: any[] = [];

            // From Supabase
            const { data } = await supabase
                .from('consultations')
                .select('*')
                .eq('user_id', user.id)
                .order('created_at', { ascending: false })
                .limit(1);
            if (data && data.length > 0) consultations = data;

            // From LocalStorage (user-specific)
            try {
                const storageKey = `arovia_consultation_history_${user.id}`;
                const localHistory = JSON.parse(localStorage.getItem(storageKey) || '[]');
                if (localHistory.length > 0) {
                    consultations = [...consultations, ...localHistory];
                    consultations.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                }
            } catch (e) { console.error(e); }

            if (!cancelled && consultations.length > 0) {
                setLatestConsultation(consultations[0]);
            }
        };

        fetchHistory();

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

    // Stored Prakriti result in the shared `ayurvedic_profile` format (null if none)
    const ayurvedicUi = ayurvedic;
    const ayurvedicTraits = ayurvedic ? getDefiningTraits(ayurvedic) : [];

    // Helper to get Dosha Color
    const getDoshaColor = (dosha: string) => {
        if (!dosha) return "bg-slate-100 text-slate-800";
        if (dosha.includes("vata")) return "bg-blue-50 text-blue-700 border-blue-200";
        if (dosha.includes("pitta")) return "bg-orange-50 text-orange-700 border-orange-200";
        if (dosha.includes("kapha")) return "bg-green-50 text-green-700 border-green-200";
        return "bg-slate-100 text-slate-800";
    };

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

            {/* --- AYURVEDIC PROFILE SECTION (NEW) --- */}
            {/* Temporarily hidden for Phase 1 */}
            {false && ayurvedicUi && (
                <div className="grid md:grid-cols-2 gap-6">
                    <Card className="border-teal-100 shadow-sm overflow-hidden">
                        <CardHeader className="bg-teal-50/50 pb-4">
                            <CardTitle className="flex items-center gap-2 text-teal-800">
                                <Leaf className="h-5 w-5" />
                                Prakriti (Constitution)
                            </CardTitle>
                            <CardDescription>
                                Your inherent nature determined at birth.
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="pt-6 space-y-4">
                            <div className="flex items-center justify-between">
                                <span className="text-sm font-medium text-slate-500">Dominant Dosha</span>
                                <Badge className={`text-base px-3 py-1 capitalize ${getDoshaColor(ayurvedicUi!.primaryDosha)}`}>
                                    {ayurvedicUi!.primaryDosha}
                                </Badge>
                            </div>

                            <div className="space-y-2">
                                <Label className="text-xs uppercase tracking-wider text-slate-400">Doshic Balance</Label>
                                <div className="space-y-2">
                                    <div className="flex items-center gap-3 text-sm">
                                        <span className="w-12 font-medium text-blue-600">Vata</span>
                                        <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                                            <div className="h-full bg-blue-400" style={{ width: `${ayurvedicUi!.scores.vata}%` }} />
                                        </div>
                                        <span className="w-8 text-right text-slate-500">{ayurvedicUi!.scores.vata}%</span>
                                    </div>
                                    <div className="flex items-center gap-3 text-sm">
                                        <span className="w-12 font-medium text-orange-600">Pitta</span>
                                        <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                                            <div className="h-full bg-orange-400" style={{ width: `${ayurvedicUi!.scores.pitta}%` }} />
                                        </div>
                                        <span className="w-8 text-right text-slate-500">{ayurvedicUi!.scores.pitta}%</span>
                                    </div>
                                    <div className="flex items-center gap-3 text-sm">
                                        <span className="w-12 font-medium text-green-600">Kapha</span>
                                        <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                                            <div className="h-full bg-green-400" style={{ width: `${ayurvedicUi!.scores.kapha}%` }} />
                                        </div>
                                        <span className="w-8 text-right text-slate-500">{ayurvedicUi!.scores.kapha}%</span>
                                    </div>
                                </div>
                            </div>

                            <div className="pt-2">
                                <p className="text-sm text-slate-600 italic">
                                    &quot;{ayurvedicTraits[0]}&quot;
                                </p>
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="border-orange-100 shadow-sm">
                        <CardHeader className="bg-orange-50/50 pb-4">
                            <CardTitle className="flex items-center gap-2 text-orange-800">
                                <Activity className="h-5 w-5" />
                                Current Vikriti (Imbalance)
                            </CardTitle>
                            <CardDescription>
                                Based on your latest consultation.
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="pt-6">
                            {latestConsultation ? (
                                <div className="space-y-4">
                                    <div>
                                        <Label className="text-xs uppercase tracking-wider text-slate-400">Latest Issue</Label>
                                        <p className="font-medium text-lg text-slate-900 mt-1">
                                            {latestConsultation.diagnosis?.condition || "Undiagnosed"}
                                        </p>
                                        <p className="text-sm text-slate-500">
                                            {new Date(latestConsultation.created_at).toLocaleDateString()}
                                        </p>
                                    </div>

                                    {latestConsultation.diagnosis?.severity && (
                                        <div className="flex items-center gap-2">
                                            <Badge variant="outline" className="bg-white">
                                                Severity: {latestConsultation.diagnosis.severity}
                                            </Badge>
                                        </div>
                                    )}

                                    <div className="bg-orange-50 p-3 rounded-lg border border-orange-100 text-sm text-orange-800">
                                        <div className="flex items-start gap-2">
                                            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                                            <p>
                                                This condition may be aggravating your <strong>{ayurvedicUi!.primaryDosha}</strong> dosha.
                                            </p>
                                        </div>
                                    </div>

                                    <Button variant="ghost" className="w-full text-teal-600 hover:text-teal-700 hover:bg-teal-50" asChild>
                                        <Link href="/dashboard/history">
                                            View History <ArrowRight className="ml-2 h-4 w-4" />
                                        </Link>
                                    </Button>
                                </div>
                            ) : (
                                <div className="text-center py-6 space-y-3">
                                    <div className="bg-orange-100 w-12 h-12 rounded-full flex items-center justify-center mx-auto text-orange-500">
                                        <Activity className="h-6 w-6" />
                                    </div>
                                    <p className="text-sm text-slate-500">
                                        No recent consultations found. Start a diagnosis to identify your current imbalances.
                                    </p>
                                    <Button variant="outline" className="border-orange-200 text-orange-700 hover:bg-orange-50" asChild>
                                        <Link href="/dashboard/consult">Start Diagnosis</Link>
                                    </Button>
                                </div>
                            )}
                        </CardContent>
                    </Card>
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
