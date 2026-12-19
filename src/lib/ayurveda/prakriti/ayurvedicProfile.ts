/**
 * Stored Prakriti result (user metadata key: `ayurvedic_profile`)
 *
 * One format for every reader. Raw answers and the questionnaire version are
 * kept so scores can be recomputed if the question weights change.
 */

import { z } from 'zod';
import { DoshaScores, DoshaType, PrakritiProfile, PrakritiType } from '../types';
import { PRAKRITI_QUESTIONS } from './prakritiQuestionnaire';
import { PrakritiAnswers, scorePrakritiAnswers } from './prakritiEngine';

export const PRAKRITI_QUESTIONNAIRE_VERSION = '1.0';
export const PRAKRITI_QUESTIONS_TOTAL = 60;

export interface StoredAyurvedicProfile {
    scores: DoshaScores;
    primaryDosha: DoshaType;
    secondaryDosha: DoshaType | null;
    type: PrakritiType;
    questionsAnswered: number;
    questionsTotal: 60;
    answers: PrakritiAnswers;
    questionnaireVersion: '1.0';
    /** ISO 8601 timestamp */
    assessedAt: string;
}

const doshaSchema = z.enum(['vata', 'pitta', 'kapha']);
const percentSchema = z.number().min(0).max(100);

const storedAyurvedicProfileSchema = z.object({
    scores: z.object({ vata: percentSchema, pitta: percentSchema, kapha: percentSchema }),
    primaryDosha: doshaSchema,
    secondaryDosha: doshaSchema.nullable(),
    type: z.enum([
        'vata', 'pitta', 'kapha',
        'vata-pitta', 'pitta-vata', 'vata-kapha', 'kapha-vata', 'pitta-kapha', 'kapha-pitta',
        'tridoshic',
    ]),
    questionsAnswered: z.number().int().min(0).max(PRAKRITI_QUESTIONS_TOTAL),
    questionsTotal: z.literal(PRAKRITI_QUESTIONS_TOTAL),
    answers: z.record(z.string(), z.number().int().min(0)),
    questionnaireVersion: z.literal(PRAKRITI_QUESTIONNAIRE_VERSION),
    assessedAt: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'assessedAt must be a date'),
});

/** Keep only answers to known questions with a valid option index. */
export function cleanPrakritiAnswers(answers: PrakritiAnswers): PrakritiAnswers {
    const clean: PrakritiAnswers = {};
    for (const question of PRAKRITI_QUESTIONS) {
        const index = answers[question.id];
        if (Number.isInteger(index) && question.options[index]) {
            clean[question.id] = index;
        }
    }
    return clean;
}

/**
 * Primary and secondary dosha from the type label.
 * Dual types name both ('vata-pitta' => vata, pitta); single types and
 * tridoshic have no secondary dosha (tridoshic uses the highest score).
 */
function doshasFromType(type: PrakritiType, scores: DoshaScores): Pick<StoredAyurvedicProfile, 'primaryDosha' | 'secondaryDosha'> {
    if (type === 'tridoshic') {
        const [highest] = (Object.entries(scores) as [DoshaType, number][]).sort(([, a], [, b]) => b - a);
        return { primaryDosha: highest[0], secondaryDosha: null };
    }
    const [primary, secondary] = type.split('-') as [DoshaType, DoshaType | undefined];
    return { primaryDosha: primary, secondaryDosha: secondary ?? null };
}

/**
 * Score answers and build the stored profile.
 * Returns null when no valid answer is given.
 */
export function buildAyurvedicProfile(answers: PrakritiAnswers, now: Date = new Date()): StoredAyurvedicProfile | null {
    const clean = cleanPrakritiAnswers(answers);
    const result = scorePrakritiAnswers(clean);
    if (!result.prakriti) return null;

    return {
        scores: result.scores,
        ...doshasFromType(result.prakriti, result.scores),
        type: result.prakriti,
        questionsAnswered: result.questionsAnswered,
        questionsTotal: PRAKRITI_QUESTIONS_TOTAL,
        answers: clean,
        questionnaireVersion: PRAKRITI_QUESTIONNAIRE_VERSION,
        assessedAt: now.toISOString(),
    };
}

/**
 * Read `ayurvedic_profile` from user metadata.
 * Returns null for missing, malformed or older formats.
 */
export function parseAyurvedicProfile(value: unknown): StoredAyurvedicProfile | null {
    const parsed = storedAyurvedicProfileSchema.safeParse(value);
    return parsed.success ? (parsed.data as StoredAyurvedicProfile) : null;
}

/** Add new answers on top of the ones already stored (new answers win). */
export function mergePrakritiAnswers(stored: StoredAyurvedicProfile | null, answers: PrakritiAnswers): PrakritiAnswers {
    return cleanPrakritiAnswers({ ...(stored?.answers ?? {}), ...answers });
}

/**
 * Up to `max` chosen option texts that point to the primary dosha,
 * highest-weighted first. Used for "defining traits".
 */
export function getDefiningTraits(profile: StoredAyurvedicProfile, max = 3): string[] {
    return PRAKRITI_QUESTIONS
        .map((question) => question.options[profile.answers[question.id]])
        .filter((option): option is NonNullable<typeof option> => Boolean(option) && option.dosha === profile.primaryDosha)
        .sort((a, b) => b.weight - a.weight)
        .slice(0, max)
        .map((option) => option.text);
}

/** Display label for a type, e.g. 'vata-pitta' => 'Vata-Pitta'. */
export function formatPrakritiType(type: PrakritiType): string {
    return type
        .split('-')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('-');
}

/** Convert to the engine's PrakritiProfile shape (e.g. for care pathways). */
export function toPrakritiProfile(profile: StoredAyurvedicProfile): PrakritiProfile {
    const textsFor = (categories: string[]) => PRAKRITI_QUESTIONS
        .filter((question) => categories.includes(question.category))
        .map((question) => question.options[profile.answers[question.id]]?.text)
        .filter((text): text is string => Boolean(text));

    return {
        prakriti: profile.type,
        doshicTendencies: profile.scores,
        confidence: profile.questionsAnswered / profile.questionsTotal,
        assessmentMethod: 'questionnaire',
        assessedAt: new Date(profile.assessedAt),
        definingCharacteristics: {
            physical: textsFor(['physical']),
            physiological: textsFor(['digestive', 'sleep']),
            mental: textsFor(['mental']),
            behavioral: [],
        },
    };
}
