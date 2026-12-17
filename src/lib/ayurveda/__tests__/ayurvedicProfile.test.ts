import { describe, it, expect } from 'vitest';
import type { User } from '@supabase/supabase-js';
import {
    buildAyurvedicProfile,
    formatPrakritiType,
    getDefiningTraits,
    mergePrakritiAnswers,
    parseAyurvedicProfile,
    toPrakritiProfile,
} from '../prakriti/ayurvedicProfile';
import { resolveHealthPersona } from '@/lib/healthPersona';

const NOW = new Date('2026-12-17T10:00:00.000Z');

describe('buildAyurvedicProfile', () => {
    it('builds the stored format from answers', () => {
        // P1 vata 5, P2 pitta 4, P3 kapha 3, P4 vata 2 => 50 / 29 / 21 => vata
        const profile = buildAyurvedicProfile({ P1: 0, P2: 1, P3: 2, P4: 0 }, NOW);

        expect(profile).toEqual({
            scores: { vata: 50, pitta: 29, kapha: 21 },
            primaryDosha: 'vata',
            secondaryDosha: null,
            type: 'vata',
            questionsAnswered: 4,
            questionsTotal: 60,
            answers: { P1: 0, P2: 1, P3: 2, P4: 0 },
            questionnaireVersion: '1.0',
            assessedAt: '2026-12-17T10:00:00.000Z',
        });
    });

    it('sets primary and secondary dosha for a dual type', () => {
        // pitta 42 / vata 33 / kapha 25 => pitta-vata
        const profile = buildAyurvedicProfile({ P1: 1, P2: 0, P3: 2 }, NOW);
        expect(profile?.type).toBe('pitta-vata');
        expect(profile?.primaryDosha).toBe('pitta');
        expect(profile?.secondaryDosha).toBe('vata');
    });

    it('has no secondary dosha for a tridoshic type', () => {
        // vata 5, pitta 4, kapha 5 => 36 / 29 / 36 => tridoshic
        const profile = buildAyurvedicProfile({ P1: 0, P2: 1, P3: 2, P4: 2 }, NOW);
        expect(profile?.type).toBe('tridoshic');
        expect(profile?.secondaryDosha).toBeNull();
        expect(['vata', 'kapha']).toContain(profile?.primaryDosha);
    });

    it('drops unknown questions and invalid options', () => {
        const profile = buildAyurvedicProfile({ P1: 2, NOPE: 0, P2: 9, P3: 1.5 }, NOW);
        expect(profile?.answers).toEqual({ P1: 2 });
        expect(profile?.questionsAnswered).toBe(1);
    });

    it('returns null when nothing valid was answered', () => {
        expect(buildAyurvedicProfile({}, NOW)).toBeNull();
        expect(buildAyurvedicProfile({ NOPE: 0 }, NOW)).toBeNull();
    });
});

describe('parseAyurvedicProfile (loading)', () => {
    it('loads what was saved, after a JSON round trip like user metadata', () => {
        const saved = buildAyurvedicProfile({ P1: 0, P2: 1, D1: 2 }, NOW);
        const loaded = parseAyurvedicProfile(JSON.parse(JSON.stringify(saved)));
        expect(loaded).toEqual(saved);
    });

    it('returns null for missing values', () => {
        expect(parseAyurvedicProfile(undefined)).toBeNull();
        expect(parseAyurvedicProfile(null)).toBeNull();
        expect(parseAyurvedicProfile('vata')).toBeNull();
    });

    it('returns null for the old format', () => {
        expect(parseAyurvedicProfile({
            prakriti: 'vata-pitta',
            primaryDosha: 'vata',
            doshicTendencies: { vata: 50, pitta: 40, kapha: 10 },
            characteristics: ['Thin frame'],
        })).toBeNull();
    });

    it('returns null for an unknown questionnaire version or bad values', () => {
        const saved = buildAyurvedicProfile({ P1: 0 }, NOW)!;
        expect(parseAyurvedicProfile({ ...saved, questionnaireVersion: '2.0' })).toBeNull();
        expect(parseAyurvedicProfile({ ...saved, scores: { vata: 150, pitta: 0, kapha: 0 } })).toBeNull();
        expect(parseAyurvedicProfile({ ...saved, assessedAt: 'yesterday' })).toBeNull();
    });
});

describe('mergePrakritiAnswers (resuming)', () => {
    it('keeps earlier answers and lets new answers win', () => {
        const saved = buildAyurvedicProfile({ P1: 0, P2: 1 }, NOW);
        expect(mergePrakritiAnswers(saved, { P2: 2, P3: 0 })).toEqual({ P1: 0, P2: 2, P3: 0 });
    });

    it('works when nothing was saved yet', () => {
        expect(mergePrakritiAnswers(null, { P1: 1 })).toEqual({ P1: 1 });
    });
});

describe('display helpers', () => {
    it('formats type labels', () => {
        expect(formatPrakritiType('vata-pitta')).toBe('Vata-Pitta');
        expect(formatPrakritiType('tridoshic')).toBe('Tridoshic');
    });

    it('lists traits that match the primary dosha, highest weight first', () => {
        // P1 (vata, weight 5), P4 (vata, weight 2), P2 (pitta)
        const profile = buildAyurvedicProfile({ P1: 0, P4: 0, P2: 1 }, NOW)!;
        expect(getDefiningTraits(profile)).toEqual([
            'Thin, light, hard to gain weight',
            'Small, dry, active, dark brown/black',
        ]);
    });

    it('converts to the engine PrakritiProfile shape', () => {
        const profile = buildAyurvedicProfile({ P1: 0, P2: 1, P3: 2, P4: 0 }, NOW)!;
        const engine = toPrakritiProfile(profile);
        expect(engine.prakriti).toBe('vata');
        expect(engine.doshicTendencies).toEqual(profile.scores);
        expect(engine.confidence).toBeCloseTo(4 / 60);
        expect(engine.assessedAt.toISOString()).toBe(profile.assessedAt);
        expect(engine.definingCharacteristics.physical).toHaveLength(4);
    });
});

describe('resolveHealthPersona', () => {
    const userWith = (ayurvedic_profile: unknown) =>
        ({ id: 'u1', user_metadata: { ayurvedic_profile } } as unknown as User);

    it('reads the stored format', () => {
        const saved = buildAyurvedicProfile({ P1: 0 }, NOW);
        expect(resolveHealthPersona(userWith(saved), null).ayurvedic).toEqual(saved);
    });

    it('gives null for the old format', () => {
        const legacy = { primaryDosha: 'vata', doshicTendencies: { vata: 60, pitta: 30, kapha: 10 } };
        expect(resolveHealthPersona(userWith(legacy), null).ayurvedic).toBeNull();
    });
});
