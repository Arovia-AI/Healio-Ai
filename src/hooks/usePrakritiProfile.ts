"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/lib/supabase";
import type { PrakritiAnswers } from "@/lib/ayurveda/prakriti/prakritiEngine";
import {
    buildAyurvedicProfile,
    mergePrakritiAnswers,
    parseAyurvedicProfile,
    type StoredAyurvedicProfile,
} from "@/lib/ayurveda/prakriti/ayurvedicProfile";

export type PrakritiSaveStatus = "idle" | "saving" | "saved" | "error";

/** Save a Prakriti result to the signed-in user's metadata as `ayurvedic_profile`. */
export async function saveAyurvedicProfile(profile: StoredAyurvedicProfile): Promise<void> {
    const { error } = await supabase.auth.updateUser({ data: { ayurvedic_profile: profile } });
    if (error) throw error;
}

/**
 * Load the stored Prakriti answers and save after every answer.
 * Saves run one after another so a slow request can't overwrite a newer one.
 */
export function usePrakritiProfile() {
    const { user, loading } = useAuth();
    const stored = useMemo(
        () => parseAyurvedicProfile(user?.user_metadata?.ayurvedic_profile),
        [user]
    );

    // Answers given on this screen, on top of what was already stored
    const localAnswersRef = useRef<PrakritiAnswers>({});
    const [localAnswers, setLocalAnswers] = useState<PrakritiAnswers>({});
    const [status, setStatus] = useState<PrakritiSaveStatus>("idle");
    const queueRef = useRef<Promise<void>>(Promise.resolve());
    const pendingRef = useRef(0);

    const answers = useMemo(() => mergePrakritiAnswers(stored, localAnswers), [stored, localAnswers]);
    const profile = useMemo(() => buildAyurvedicProfile(answers), [answers]);

    const saveAnswer = useCallback((questionId: string, optionIndex: number) => {
        localAnswersRef.current = { ...localAnswersRef.current, [questionId]: optionIndex };
        setLocalAnswers(localAnswersRef.current);

        const next = buildAyurvedicProfile(mergePrakritiAnswers(stored, localAnswersRef.current));
        if (!next || !user) return;

        pendingRef.current += 1;
        setStatus("saving");
        queueRef.current = queueRef.current
            .then(() => saveAyurvedicProfile(next))
            .then(() => {
                pendingRef.current -= 1;
                if (pendingRef.current === 0) setStatus("saved");
            })
            .catch((err) => {
                pendingRef.current -= 1;
                console.error("Saving Prakriti answer failed:", err);
                setStatus("error");
                toast.error("Couldn't save your answer. Please check your connection and try again.");
            });
    }, [stored, user]);

    return { answers, profile, saveAnswer, status, loading, isSignedIn: Boolean(user) };
}
