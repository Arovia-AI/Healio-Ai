import Link from "next/link";
import { ArrowRight, Leaf } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { DoshaType } from "@/lib/ayurveda/types";
import {
    PRAKRITI_QUESTIONS_TOTAL,
    formatPrakritiType,
    getDefiningTraits,
    type StoredAyurvedicProfile,
} from "@/lib/ayurveda/prakriti/ayurvedicProfile";

export const PRAKRITI_QUESTIONNAIRE_HREF = "/dashboard/profile/prakriti";

const DOSHA_STYLES: Record<DoshaType, { label: string; text: string; bar: string; badge: string }> = {
    vata: { label: "Vata", text: "text-blue-600", bar: "bg-blue-400", badge: "bg-blue-50 text-blue-700 border-blue-200" },
    pitta: { label: "Pitta", text: "text-orange-600", bar: "bg-orange-400", badge: "bg-orange-50 text-orange-700 border-orange-200" },
    kapha: { label: "Kapha", text: "text-green-600", bar: "bg-green-400", badge: "bg-green-50 text-green-700 border-green-200" },
};
const DOSHA_ORDER: DoshaType[] = ["vata", "pitta", "kapha"];

const DISCLAIMER = "Self-assessment for wellness guidance, not a diagnosis.";

type PrakritiProfileCardProps = {
    /** Saved result, or null if the user hasn't taken the questionnaire */
    profile: StoredAyurvedicProfile | null;
    /** Whether the questionnaire page is available (its own Phase 2 flag) */
    canRefine: boolean;
};

/**
 * Prakriti (birth constitution) card for the profile page.
 * Renders nothing when there's no result and the questionnaire isn't available.
 */
export function PrakritiProfileCard({ profile, canRefine }: PrakritiProfileCardProps) {
    if (!profile && !canRefine) return null;

    return (
        <Card className="border-teal-100 shadow-sm overflow-hidden">
            <CardHeader className="bg-teal-50/50 pb-4">
                <CardTitle className="flex items-center gap-2 text-teal-800">
                    <Leaf className="h-5 w-5" />
                    Prakriti (Your nature)
                </CardTitle>
                <CardDescription>Your natural constitution, the way you&apos;ve been most of your life.</CardDescription>
            </CardHeader>

            <CardContent className="pt-6">
                {profile ? <PrakritiResult profile={profile} canRefine={canRefine} /> : <PrakritiEmptyState />}
            </CardContent>
        </Card>
    );
}

function PrakritiResult({ profile, canRefine }: { profile: StoredAyurvedicProfile; canRefine: boolean }) {
    const traits = getDefiningTraits(profile, 3);

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm font-medium text-slate-500">Your type</span>
                <Badge className={`text-base px-3 py-1 ${DOSHA_STYLES[profile.primaryDosha].badge}`}>
                    {formatPrakritiType(profile.type)}
                </Badge>
            </div>

            <div className="space-y-2" role="list" aria-label="Dosha balance">
                {DOSHA_ORDER.map((dosha) => (
                    <div key={dosha} role="listitem" className="flex items-center gap-3 text-sm">
                        <span className={`w-12 font-medium ${DOSHA_STYLES[dosha].text}`}>{DOSHA_STYLES[dosha].label}</span>
                        <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div className={`h-full ${DOSHA_STYLES[dosha].bar}`} style={{ width: `${profile.scores[dosha]}%` }} />
                        </div>
                        <span className="w-10 text-right text-slate-500">{profile.scores[dosha]}%</span>
                    </div>
                ))}
            </div>

            <p className="text-sm text-slate-600">
                Based on {profile.questionsAnswered} of {PRAKRITI_QUESTIONS_TOTAL} questions
            </p>

            {traits.length > 0 && (
                <div className="space-y-1.5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">What points to this</p>
                    <ul className="space-y-1 text-sm text-slate-700">
                        {traits.map((trait) => (
                            <li key={trait} className="flex items-start gap-2">
                                <span className="text-teal-500 mt-0.5" aria-hidden="true">•</span>
                                {trait}
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            <div className="flex flex-col-reverse gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-slate-400">{DISCLAIMER}</p>
                {canRefine && (
                    <Button variant="outline" className="min-h-11 border-teal-200 text-teal-700 hover:bg-teal-50" asChild>
                        <Link href={PRAKRITI_QUESTIONNAIRE_HREF}>
                            Refine <ArrowRight className="ml-1 h-4 w-4" />
                        </Link>
                    </Button>
                )}
            </div>
        </div>
    );
}

function PrakritiEmptyState() {
    return (
        <div className="text-center py-4 space-y-3">
            <div className="bg-teal-50 w-12 h-12 rounded-full flex items-center justify-center mx-auto text-teal-600">
                <Leaf className="h-6 w-6" />
            </div>
            <p className="text-sm text-slate-600 max-w-sm mx-auto">
                Answer a few questions about how you&apos;ve been most of your life to learn your natural balance of Vata, Pitta and Kapha.
            </p>
            <Button className="min-h-11 bg-teal-600 hover:bg-teal-700 text-white" asChild>
                <Link href={PRAKRITI_QUESTIONNAIRE_HREF}>Discover your Prakriti</Link>
            </Button>
            <p className="text-xs text-slate-400">{DISCLAIMER}</p>
        </div>
    );
}
