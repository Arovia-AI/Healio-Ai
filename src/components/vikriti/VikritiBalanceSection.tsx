"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { useVikritiCheckins } from "@/hooks/useVikritiCheckins";
import { PHASE_CONFIG } from "@/lib/phaseConfig";
import { parseAyurvedicProfile } from "@/lib/ayurveda/prakriti/ayurvedicProfile";
import {
    buildCheckinWearableSummary,
    calculateCurrentBalance,
    scoreSingleCheckin,
    type CheckinAnswers,
    type CheckinKind,
    type CheckinWearableSummary,
} from "@/lib/ayurveda/vikriti/vikritiCheckin";
import type { LatestBiometricsSummary } from "@/types/healthSync";
import { PRAKRITI_QUESTIONNAIRE_HREF } from "@/components/prakriti/PrakritiProfileCard";
import { CurrentBalanceCard } from "./CurrentBalanceCard";
import { VikritiCheckinDialog } from "./VikritiCheckinDialog";

type VikritiBalanceSectionProps = {
    /** Health Sync's latest readings (read only) */
    metrics: LatestBiometricsSummary;
    /** Whether any wearable/source is connected in Health Sync */
    hasWearable: boolean;
};

/**
 * Current balance card + check-in dialog for Health Sync.
 * Render only behind PHASE_CONFIG.showDoshaWidgets.
 */
export function VikritiBalanceSection({ metrics, hasWearable }: VikritiBalanceSectionProps) {
    const { user } = useAuth();
    const { records, status, saveCheckin, reload } = useVikritiCheckins();
    const [dialogKind, setDialogKind] = useState<CheckinKind | null>(null);
    const [saving, setSaving] = useState(false);
    // "Now" is fixed per load so render stays pure; refreshed after each save.
    const [now, setNow] = useState(() => new Date());

    const rawProfile: unknown = user?.user_metadata?.ayurvedic_profile;
    const prakriti = useMemo(() => parseAyurvedicProfile(rawProfile)?.scores, [rawProfile]);

    const balance = useMemo(() => calculateCurrentBalance(records, prakriti, now), [records, prakriti, now]);
    const wearableSummary = useMemo(() => buildCheckinWearableSummary(metrics, hasWearable), [metrics, hasWearable]);

    const handleSubmit = async (answers: CheckinAnswers, summary: CheckinWearableSummary | null) => {
        if (!dialogKind) return;
        setSaving(true);
        const savedAt = new Date();
        const result = await saveCheckin({
            kind: dialogKind,
            answers,
            wearableSummary: summary,
            scores: scoreSingleCheckin(answers, summary, prakriti, savedAt),
        });
        setSaving(false);

        if (result === "saved") {
            setNow(savedAt);
            setDialogKind(null);
            toast.success("Check-in saved", { description: "Thanks! Your current balance has been updated." });
        } else if (result === "unavailable") {
            setDialogKind(null);
            toast.info("Check-ins aren't available yet", { description: "We're still setting this up. Please try again later." });
        } else if (result === "signed-out") {
            toast.error("Please sign in to save your check-in.");
        } else {
            toast.error("Couldn't save your check-in", { description: "Please try again in a moment." });
        }
    };

    return (
        <>
            <CurrentBalanceCard
                status={status}
                balance={balance}
                hasPrakriti={Boolean(prakriti)}
                prakritiHref={PHASE_CONFIG.showPrakritiAssessment ? PRAKRITI_QUESTIONNAIRE_HREF : null}
                onCheckIn={setDialogKind}
                onRetry={() => void reload()}
            />
            <VikritiCheckinDialog
                open={dialogKind !== null}
                onOpenChange={(open) => !open && !saving && setDialogKind(null)}
                kind={dialogKind ?? "weekly"}
                hasWearable={hasWearable}
                wearableSummary={wearableSummary}
                saving={saving}
                onSubmit={handleSubmit}
            />
        </>
    );
}
