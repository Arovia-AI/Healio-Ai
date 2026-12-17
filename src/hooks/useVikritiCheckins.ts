"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/lib/supabase";
import type { DoshaScores } from "@/lib/ayurveda/types";
import {
    VIKRITI_CHECKIN_VERSION,
    parseCheckinAnswers,
    parseWearableSummary,
    type CheckinAnswers,
    type CheckinKind,
    type CheckinRecord,
    type CheckinWearableSummary,
} from "@/lib/ayurveda/vikriti/vikritiCheckin";

const TABLE = "vikriti_checkins";
/** Enough rows for a 14-day window even with daily check-ins. */
const LOAD_LIMIT = 60;

/**
 * loading     – first load in progress
 * ready       – rows loaded (possibly none)
 * unavailable – the vikriti_checkins table doesn't exist yet in this database
 * error       – any other load failure
 */
export type CheckinsStatus = "loading" | "ready" | "unavailable" | "error";

export type SaveCheckinResult = "saved" | "unavailable" | "error" | "signed-out";

export interface NewCheckin {
    kind: CheckinKind;
    answers: CheckinAnswers;
    wearableSummary: CheckinWearableSummary | null;
    scores: DoshaScores | null;
}

type DbError = { code?: string; message?: string } | null;

/** True when Postgres/PostgREST says the table is missing (not created yet). */
export function isMissingTableError(error: DbError): boolean {
    if (!error) return false;
    if (error.code === "42P01" || error.code === "PGRST205") return true;
    const message = (error.message ?? "").toLowerCase();
    return message.includes(TABLE) && (message.includes("does not exist") || message.includes("schema cache"));
}

type LoadResult = { status: "ready"; records: CheckinRecord[] } | { status: "unavailable" | "error" };

/** Fetch the user's most recent check-ins. Never throws. */
async function fetchCheckins(userId: string): Promise<LoadResult> {
    try {
        const { data, error } = await supabase
            .from(TABLE)
            .select("created_at, kind, answers, wearable_summary")
            .eq("user_id", userId)
            .order("created_at", { ascending: false })
            .limit(LOAD_LIMIT);

        if (error) {
            if (isMissingTableError(error)) return { status: "unavailable" };
            console.error("Vikriti check-ins: load failed:", error);
            return { status: "error" };
        }

        return {
            status: "ready",
            records: (data ?? []).map((row) => ({
                createdAt: String(row.created_at),
                kind: row.kind === "daily" ? "daily" : "weekly",
                answers: parseCheckinAnswers(row.answers),
                wearableSummary: parseWearableSummary(row.wearable_summary),
            })),
        };
    } catch (err) {
        console.error("Vikriti check-ins: load failed:", err);
        return { status: "error" };
    }
}

/** Load and save the signed-in user's Vikriti check-ins. */
export function useVikritiCheckins() {
    const { user } = useAuth();
    const userId = user?.id;
    const [records, setRecords] = useState<CheckinRecord[]>([]);
    const [status, setStatus] = useState<CheckinsStatus>("loading");

    const applyResult = useCallback((result: LoadResult) => {
        if (result.status === "ready") setRecords(result.records);
        setStatus(result.status);
    }, []);

    const load = useCallback(async () => {
        if (!userId) return;
        applyResult(await fetchCheckins(userId));
    }, [userId, applyResult]);

    useEffect(() => {
        if (!userId) return;
        let cancelled = false;
        fetchCheckins(userId).then((result) => {
            if (!cancelled) applyResult(result);
        });
        return () => {
            cancelled = true;
        };
    }, [userId, applyResult]);

    const saveCheckin = useCallback(
        async (checkin: NewCheckin): Promise<SaveCheckinResult> => {
            if (!userId) return "signed-out";
            try {
                // created_at is set by the database, never by the app.
                const { error } = await supabase.from(TABLE).insert({
                    user_id: userId,
                    kind: checkin.kind,
                    answers: checkin.answers,
                    wearable_summary: checkin.wearableSummary,
                    vata: checkin.scores?.vata ?? null,
                    pitta: checkin.scores?.pitta ?? null,
                    kapha: checkin.scores?.kapha ?? null,
                    questionnaire_version: VIKRITI_CHECKIN_VERSION,
                });

                if (error) {
                    if (isMissingTableError(error)) {
                        setStatus("unavailable");
                        return "unavailable";
                    }
                    console.error("Vikriti check-ins: save failed:", error);
                    return "error";
                }

                await load();
                return "saved";
            } catch (err) {
                console.error("Vikriti check-ins: save failed:", err);
                return "error";
            }
        },
        [userId, load]
    );

    return { records, status, isSignedIn: Boolean(userId), saveCheckin, reload: load };
}
