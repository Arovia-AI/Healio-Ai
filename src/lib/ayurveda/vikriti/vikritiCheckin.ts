/**
 * Vikriti check-in (Health Sync)
 *
 * Short weekly check-in (plus an optional daily two-tap version) for what a
 * wearable can't measure, combined with Health Sync data where available.
 * Scores go through evaluateVikritiSignals() so they share the step-1
 * baseline, minimum-signal and severity rules.
 *
 * Wellness self-assessment only, not a diagnosis. Option → dosha mappings
 * and signal points are for Sukhada to review.
 */

import type { DoshaScores, DoshaType } from '../types';
import type { LatestBiometricsSummary } from '@/types/healthSync';
import { evaluateVikritiSignals, type VikritiSeason } from './vikritiEngine';

export const VIKRITI_CHECKIN_VERSION = '1.0';

/** Rolling window used for the current balance. */
export const CHECKIN_WINDOW_DAYS = 14;
/** A check-in this many days old counts half as much as the latest one. */
export const CHECKIN_HALF_LIFE_DAYS = 7;
/** No verdict is shown with fewer check-ins than this in the window. */
export const MIN_CHECKINS_FOR_VERDICT = 2;
/** Show a reminder when the last check-in is older than this. */
export const REMINDER_AFTER_DAYS = 7;
/** Points for each non-balanced check-in answer. */
export const CHECKIN_ANSWER_POINTS = 10;

export type CheckinKind = 'weekly' | 'daily';

export type CheckinQuestionId = 'digestion' | 'bowels' | 'appetite' | 'energy' | 'mood' | 'skin' | 'sleep';

export interface CheckinQuestion {
    id: CheckinQuestionId;
    question: string;
    /** Always 4 options, in order: balanced / Vata / Pitta / Kapha */
    options: [string, string, string, string];
}

/** Dosha for each option index; index 0 is balanced. */
export const OPTION_DOSHAS: readonly (DoshaType | null)[] = [null, 'vata', 'pitta', 'kapha'];

export const CHECKIN_QUESTIONS: Record<CheckinQuestionId, CheckinQuestion> = {
    digestion: {
        id: 'digestion',
        question: 'How has your digestion been?',
        options: ['Normal', 'Irregular, gassy', 'Acidic, burning', 'Heavy, sluggish'],
    },
    bowels: {
        id: 'bowels',
        question: 'Bowel movements?',
        options: ['Regular', 'Dry or constipated', 'Loose or frequent', 'Slow, sticky'],
    },
    appetite: {
        id: 'appetite',
        question: 'Appetite?',
        options: ['Steady', 'Comes and goes', 'Sharp, irritable if late', 'Low'],
    },
    energy: {
        id: 'energy',
        question: 'Energy through the day?',
        options: ['Steady', 'Bursts then crashes', 'Driven, intense', 'Heavy, slow to start'],
    },
    mood: {
        id: 'mood',
        question: 'Mind and mood?',
        options: ['Calm', 'Anxious, scattered', 'Irritable, impatient', 'Low, unmotivated'],
    },
    skin: {
        id: 'skin',
        question: 'Skin?',
        options: ['Normal', 'Dry', 'Hot, red, breakouts', 'Oily, congested'],
    },
    sleep: {
        id: 'sleep',
        question: 'Sleep?',
        options: ['Good', 'Light, waking often', 'Waking hot at night', 'Heavy, oversleeping'],
    },
};

const WEEKLY_QUESTION_IDS: CheckinQuestionId[] = ['digestion', 'bowels', 'appetite', 'energy', 'mood', 'skin'];
const DAILY_QUESTION_IDS: CheckinQuestionId[] = ['digestion', 'mood'];

/**
 * Questions for a check-in. The weekly one adds sleep only when no wearable
 * is connected; the daily one is always digestion + mood.
 */
export function getCheckinQuestions(kind: CheckinKind, hasWearable: boolean): CheckinQuestion[] {
    const ids = kind === 'daily'
        ? DAILY_QUESTION_IDS
        : hasWearable ? WEEKLY_QUESTION_IDS : [...WEEKLY_QUESTION_IDS, 'sleep' as const];
    return ids.map((id) => CHECKIN_QUESTIONS[id]);
}

/** question id → option index (0 = balanced) */
export type CheckinAnswers = Partial<Record<CheckinQuestionId, number>>;

/** Health Sync readings saved with a check-in (all optional). */
export interface CheckinWearableSummary {
    sleepHours?: number;
    sleepScore?: number;
    steps?: number;
    activeCalories?: number;
    hrvMs?: number;
    restingHeartRate?: number;
    /** User's answer to the stress hint; only asked when the hint shows */
    stressConfirmed?: boolean;
}

/** Wearable thresholds. Stress thresholds match Health Sync's own alerts. */
const SHORT_SLEEP_HOURS = 6;
const LONG_SLEEP_HOURS = 8;
const POOR_SLEEP_SCORE = 60;
const LOW_STEPS = 3000;
const HIGH_STEPS = 15000;
const HIGH_ACTIVE_CALORIES = 800;
const LOW_HRV_MS = 25;
const HIGH_RESTING_HR = 85;

/**
 * Pick the readings the check-in uses from Health Sync's latest metrics.
 * Returns null when no wearable is connected or there are no readings.
 */
export function buildCheckinWearableSummary(
    metrics: LatestBiometricsSummary | undefined,
    hasWearable: boolean
): CheckinWearableSummary | null {
    if (!hasWearable || !metrics) return null;
    const summary: CheckinWearableSummary = {};
    const copy = (key: keyof Omit<CheckinWearableSummary, 'stressConfirmed'>, value: number | undefined) => {
        if (typeof value === 'number' && Number.isFinite(value)) summary[key] = value;
    };
    copy('sleepHours', metrics.sleepDurationHours);
    copy('sleepScore', metrics.sleepScore);
    copy('steps', metrics.steps);
    copy('activeCalories', metrics.activeCalories);
    copy('hrvMs', metrics.hrvSdnnMs);
    copy('restingHeartRate', metrics.restingHeartRate);
    return Object.keys(summary).length > 0 ? summary : null;
}

/** Low HRV or a raised resting heart rate hints at stress; the user confirms it. */
export function hasStressHint(summary: CheckinWearableSummary | null | undefined): boolean {
    if (!summary) return false;
    return (summary.hrvMs != null && summary.hrvMs < LOW_HRV_MS)
        || (summary.restingHeartRate != null && summary.restingHeartRate >= HIGH_RESTING_HR);
}

type SignalPoints = { points: DoshaScores; signalCount: number };

/**
 * Signal points from one check-in: each non-balanced answer adds
 * CHECKIN_ANSWER_POINTS to its dosha. Wearable signals use the same points
 * as the engine's lifestyle rules (sleep, exercise, stress).
 */
export function collectCheckinSignals(
    answers: CheckinAnswers,
    wearable: CheckinWearableSummary | null | undefined
): SignalPoints {
    const points: DoshaScores = { vata: 0, pitta: 0, kapha: 0 };
    let signalCount = 0;
    const add = (delta: Partial<DoshaScores>) => {
        points.vata += delta.vata ?? 0;
        points.pitta += delta.pitta ?? 0;
        points.kapha += delta.kapha ?? 0;
        signalCount++;
    };

    for (const id of Object.keys(CHECKIN_QUESTIONS) as CheckinQuestionId[]) {
        const index = answers[id];
        const dosha = index == null ? null : OPTION_DOSHAS[index];
        if (dosha) add({ [dosha]: CHECKIN_ANSWER_POINTS });
    }

    if (wearable) {
        if (wearable.sleepHours != null) {
            if (wearable.sleepHours < SHORT_SLEEP_HOURS) add({ vata: 10 });
            else if (wearable.sleepHours > LONG_SLEEP_HOURS) add({ kapha: 10 });
        }
        if (wearable.sleepScore != null && wearable.sleepScore < POOR_SLEEP_SCORE) add({ vata: 15 });

        const veryActive = (wearable.steps != null && wearable.steps > HIGH_STEPS)
            || (wearable.activeCalories != null && wearable.activeCalories > HIGH_ACTIVE_CALORIES);
        if (veryActive) add({ vata: 8, pitta: 8 });
        else if (wearable.steps != null && wearable.steps < LOW_STEPS) add({ kapha: 12 });

        if (wearable.stressConfirmed === true && hasStressHint(wearable)) add({ vata: 15, pitta: 10 });
    }

    return { points, signalCount };
}

/** Season for a date (same month split as the rest of the app). */
export function getSeasonForDate(date: Date): VikritiSeason {
    const month = date.getMonth();
    if (month >= 2 && month <= 4) return 'spring';
    if (month >= 5 && month <= 6) return 'summer';
    if (month >= 7 && month <= 8) return 'monsoon';
    if (month >= 9 && month <= 10) return 'autumn';
    return 'winter';
}

/**
 * Scores for a single check-in, saved with the row. Null when the check-in
 * alone has too few signals (for example everything "balanced").
 */
export function scoreSingleCheckin(
    answers: CheckinAnswers,
    wearable: CheckinWearableSummary | null,
    prakriti: DoshaScores | undefined,
    date: Date
): DoshaScores | null {
    const { points, signalCount } = collectCheckinSignals(answers, wearable);
    const result = evaluateVikritiSignals(points, signalCount, prakriti, getSeasonForDate(date));
    return result.status === 'assessed' ? result.scores : null;
}

/** A stored check-in as the balance calculation needs it. */
export interface CheckinRecord {
    createdAt: string;
    kind: CheckinKind;
    answers: CheckinAnswers;
    wearableSummary: CheckinWearableSummary | null;
}

export type CurrentBalance =
    | { status: 'no-checkins'; reminderDue: true }
    | {
        status: 'too-few-checkins';
        checkinCount: number;
        lastCheckinAt: string;
        daysSinceLast: number;
        reminderDue: boolean;
    }
    | {
        status: 'ready';
        /** Current balance, rounded % */
        scores: DoshaScores;
        /** The user's nature (Prakriti, or 33/33/33), rounded % */
        baseline: DoshaScores;
        imbalanceSeverity: number;
        /** Dosha furthest above its natural level, or null when close to balance */
        raisedDosha: DoshaType | null;
        checkinCount: number;
        lastCheckinAt: string;
        daysSinceLast: number;
        outdated: boolean;
        reminderDue: boolean;
    };

const DAY_MS = 24 * 60 * 60 * 1000;
/** Severity up to this is the "balanced" band (see VIKRITI_CALCULATION.md). */
const BALANCED_SEVERITY = 20;

/**
 * Current balance from the 14 days up to the latest check-in. Each
 * check-in's signals are averaged with weights that halve every
 * CHECKIN_HALF_LIFE_DAYS, then run through the step-1 engine against the
 * user's Prakriti. The result is outdated once the latest check-in is more
 * than 14 days old.
 */
export function calculateCurrentBalance(
    checkins: CheckinRecord[],
    prakriti: DoshaScores | undefined,
    now: Date
): CurrentBalance {
    const dated = checkins
        .map((c) => ({ ...c, time: new Date(c.createdAt).getTime() }))
        .filter((c) => Number.isFinite(c.time))
        .sort((a, b) => b.time - a.time);

    if (dated.length === 0) return { status: 'no-checkins', reminderDue: true };

    const latest = dated[0];
    const daysSinceLast = Math.max(0, Math.floor((now.getTime() - latest.time) / DAY_MS));
    const reminderDue = daysSinceLast > REMINDER_AFTER_DAYS;
    const inWindow = dated.filter((c) => latest.time - c.time <= CHECKIN_WINDOW_DAYS * DAY_MS);

    if (inWindow.length < MIN_CHECKINS_FOR_VERDICT) {
        return {
            status: 'too-few-checkins',
            checkinCount: inWindow.length,
            lastCheckinAt: latest.createdAt,
            daysSinceLast,
            reminderDue,
        };
    }

    const weighted: DoshaScores = { vata: 0, pitta: 0, kapha: 0 };
    let totalWeight = 0;
    let signalCount = 0;
    for (const checkin of inWindow) {
        const ageDays = (latest.time - checkin.time) / DAY_MS;
        const weight = Math.pow(0.5, ageDays / CHECKIN_HALF_LIFE_DAYS);
        const signals = collectCheckinSignals(checkin.answers, checkin.wearableSummary);
        weighted.vata += signals.points.vata * weight;
        weighted.pitta += signals.points.pitta * weight;
        weighted.kapha += signals.points.kapha * weight;
        totalWeight += weight;
        signalCount += signals.signalCount;
    }
    const averaged: DoshaScores = {
        vata: weighted.vata / totalWeight,
        pitta: weighted.pitta / totalWeight,
        kapha: weighted.kapha / totalWeight,
    };

    const result = evaluateVikritiSignals(averaged, signalCount, prakriti, getSeasonForDate(new Date(latest.time)));
    // With no signals the engine simply returns the (rounded) baseline.
    const baseline = evaluateVikritiSignals({ vata: 0, pitta: 0, kapha: 0 }, 0, prakriti);
    const baselineScores = baseline.status === 'insufficient-signals' ? baseline.baseline : baseline.scores;

    const scores = result.status === 'assessed' ? result.scores : baselineScores;
    const imbalanceSeverity = result.status === 'assessed' ? result.imbalanceSeverity : 0;

    return {
        status: 'ready',
        scores,
        baseline: baselineScores,
        imbalanceSeverity,
        raisedDosha: imbalanceSeverity > BALANCED_SEVERITY ? findRaisedDosha(scores, baselineScores) : null,
        checkinCount: inWindow.length,
        lastCheckinAt: latest.createdAt,
        daysSinceLast,
        outdated: daysSinceLast > CHECKIN_WINDOW_DAYS,
        reminderDue,
    };
}

function findRaisedDosha(scores: DoshaScores, baseline: DoshaScores): DoshaType | null {
    let best: DoshaType | null = null;
    let bestGap = 0;
    for (const dosha of ['vata', 'pitta', 'kapha'] as DoshaType[]) {
        const gap = scores[dosha] - baseline[dosha];
        if (gap > bestGap) {
            best = dosha;
            bestGap = gap;
        }
    }
    return best;
}

const DOSHA_LABELS: Record<DoshaType, string> = { vata: 'Vata', pitta: 'Pitta', kapha: 'Kapha' };

/** One plain, wellness-only sentence about the balance. */
export function describeBalance(raisedDosha: DoshaType | null): string {
    return raisedDosha
        ? `${DOSHA_LABELS[raisedDosha]} is above your natural level.`
        : "You're close to your natural balance.";
}

/**
 * Read a stored answers object defensively (jsonb from the database).
 * Unknown questions and out-of-range options are dropped.
 */
export function parseCheckinAnswers(value: unknown): CheckinAnswers {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const answers: CheckinAnswers = {};
    for (const [key, index] of Object.entries(value as Record<string, unknown>)) {
        if (key in CHECKIN_QUESTIONS && Number.isInteger(index) && (index as number) >= 0 && (index as number) < 4) {
            answers[key as CheckinQuestionId] = index as number;
        }
    }
    return answers;
}

/** Read a stored wearable summary defensively; non-numbers are dropped. */
export function parseWearableSummary(value: unknown): CheckinWearableSummary | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const raw = value as Record<string, unknown>;
    const summary: CheckinWearableSummary = {};
    for (const key of ['sleepHours', 'sleepScore', 'steps', 'activeCalories', 'hrvMs', 'restingHeartRate'] as const) {
        const v = raw[key];
        if (typeof v === 'number' && Number.isFinite(v)) summary[key] = v;
    }
    if (typeof raw.stressConfirmed === 'boolean') summary.stressConfirmed = raw.stressConfirmed;
    return Object.keys(summary).length > 0 ? summary : null;
}
