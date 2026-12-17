import { describe, it, expect } from 'vitest';
import { scorePrakritiAnswers } from '../prakriti/prakritiEngine';
import { PRAKRITI_QUESTIONS } from '../prakriti/prakritiQuestionnaire';
import {
    assessVikriti,
    evaluateVikriti,
    MIN_VIKRITI_SIGNALS,
    type VikritiAssessmentData
} from '../vikriti/vikritiEngine';

type Overrides = {
    lifestyle?: Partial<VikritiAssessmentData['lifestyle']>;
    diet?: Partial<VikritiAssessmentData['diet']>;
    symptoms?: Partial<VikritiAssessmentData['symptoms']>;
    season?: VikritiAssessmentData['environment']['currentSeason'];
};

/** A symptom-free user with neutral lifestyle and diet. */
function vikritiData(overrides: Overrides = {}): VikritiAssessmentData {
    return {
        lifestyle: {
            sleepQuality: 'good-regular',
            sleepDuration: '6-8hrs',
            exerciseFrequency: 'regular-moderate',
            stressLevel: 'low',
            workType: 'moderate-activity',
            ...overrides.lifestyle
        },
        diet: {
            mealRegularity: 'mostly-regular',
            predominantTastes: [],
            foodTemperature: 'mixed',
            eatingSpeed: 'moderate',
            lateNightEating: 'occasional',
            ...overrides.diet
        },
        symptoms: {
            digestive: [],
            physical: [],
            mental: [],
            skin: [],
            sleep: [],
            ...overrides.symptoms
        },
        recentConditions: [],
        environment: {
            // Monsoon provokes Vata: the season that used to produce "100% Vata"
            currentSeason: overrides.season ?? 'monsoon',
            climate: 'moderate',
            location: { lat: 0, lon: 0 }
        }
    };
}

describe('scorePrakritiAnswers', () => {
    it('sums option weights per dosha, converts to percentages and labels the type', () => {
        // P1 vata (5) + P2 pitta (4) + P3 kapha (3) + P4 vata (2)
        // => vata 7, pitta 4, kapha 3 of 14 => 50 / 29 / 21
        const result = scorePrakritiAnswers({ P1: 0, P2: 1, P3: 2, P4: 0 });

        expect(result.scores).toEqual({ vata: 50, pitta: 29, kapha: 21 });
        expect(result.prakriti).toBe('vata');
        expect(result.questionsAnswered).toBe(4);
        expect(result.questionsTotal).toBe(60);
        expect(result.confidence).toBeCloseTo(4 / 60);
    });

    it('gives confidence 1 when all 60 questions are answered', () => {
        expect(PRAKRITI_QUESTIONS).toHaveLength(60);
        const answers = Object.fromEntries(PRAKRITI_QUESTIONS.map(q => [q.id, 0]));

        const result = scorePrakritiAnswers(answers);

        expect(result.scores).toEqual({ vata: 100, pitta: 0, kapha: 0 });
        expect(result.prakriti).toBe('vata');
        expect(result.confidence).toBe(1);
    });

    it('labels a close two-dosha split as dual-doshic', () => {
        // P1 pitta 5, P2 vata 4, P3 kapha 3 => pitta 42 / vata 33 / kapha 25
        // top dosha under 50 and within 15 of the second => pitta-vata
        const result = scorePrakritiAnswers({ P1: 1, P2: 0, P3: 2 });
        expect(result.scores).toEqual({ vata: 33, pitta: 42, kapha: 25 });
        expect(result.prakriti).toBe('pitta-vata');
    });

    it('ignores unknown questions and invalid option indexes', () => {
        const result = scorePrakritiAnswers({ P1: 2, NOPE: 0, P2: 7 });
        expect(result.questionsAnswered).toBe(1);
        expect(result.scores).toEqual({ vata: 0, pitta: 0, kapha: 100 });
    });

    it('returns no type and zero confidence when nothing is answered', () => {
        const result = scorePrakritiAnswers({});
        expect(result.prakriti).toBeNull();
        expect(result.confidence).toBe(0);
        expect(result.scores).toEqual({ vata: 0, pitta: 0, kapha: 0 });
    });
});

describe('Vikriti: healthy user', () => {
    it('gives no verdict for a symptom-free user', () => {
        const result = evaluateVikriti(vikritiData());
        expect(result.status).toBe('insufficient-signals');
        if (result.status === 'insufficient-signals') {
            expect(result.signalCount).toBe(0);
            expect(result.minSignals).toBe(MIN_VIKRITI_SIGNALS);
            expect(result.baseline).toEqual({ vata: 33, pitta: 33, kapha: 33 });
        }
    });

    it('no longer reports "100% Vata, severity 100" (regression)', () => {
        const profile = assessVikriti(vikritiData());
        expect(profile.scores).toEqual({ vata: 33, pitta: 33, kapha: 33 });
        expect(profile.imbalanceSeverity).toBe(0);
    });

    it('fixes the reproduced case: symptom-free user in winter', () => {
        // Before the fix this returned { vata: 100, pitta: 0, kapha: 0 }, severity 100
        const profile = assessVikriti(vikritiData({ season: 'winter' }));
        expect(profile.scores).toEqual({ vata: 33, pitta: 33, kapha: 33 });
        expect(profile.imbalanceSeverity).toBe(0);
        expect(evaluateVikriti(vikritiData({ season: 'winter' })).status).toBe('insufficient-signals');
    });

    it('uses the Prakriti as the baseline, so a natural Kapha type is not flagged', () => {
        const prakriti = { vata: 20, pitta: 20, kapha: 60 };
        const profile = assessVikriti(vikritiData(), prakriti);
        expect(profile.scores).toEqual(prakriti);
        expect(profile.primaryDosha).toBe('kapha');
        expect(profile.imbalanceSeverity).toBe(0);
    });

    it('gives no verdict with only one signal', () => {
        const result = evaluateVikriti(vikritiData({ symptoms: { mental: ['anxiety'] } }));
        expect(result.status).toBe('insufficient-signals');
        expect(result.signalCount).toBe(1);
    });
});

describe('Vikriti: mild imbalance', () => {
    it('reports a mild Vata imbalance from stress and anxiety', () => {
        const result = evaluateVikriti(vikritiData({
            lifestyle: { stressLevel: 'high' },
            symptoms: { mental: ['anxiety'] }
        }));

        expect(result.status).toBe('assessed');
        if (result.status !== 'assessed') return;
        expect(result.signalCount).toBe(2);
        expect(result.profile.primaryDosha).toBe('vata');
        // 21-40 = mild
        expect(result.profile.imbalanceSeverity).toBeGreaterThanOrEqual(21);
        expect(result.profile.imbalanceSeverity).toBeLessThanOrEqual(40);
    });
});

describe('Vikriti: strong imbalance', () => {
    const kaphaSignals = vikritiData({
        season: 'spring', // provokes Kapha
        lifestyle: { sleepDuration: 'more-than-8hrs', exerciseFrequency: 'none' },
        diet: { lateNightEating: 'frequent', predominantTastes: ['sweet'] },
        symptoms: {
            digestive: ['bloating'],
            physical: ['heaviness'],
            mental: ['lethargy']
        }
    });

    it('reports a strong Kapha imbalance for a balanced Prakriti', () => {
        const result = evaluateVikriti(kaphaSignals);

        expect(result.status).toBe('assessed');
        if (result.status !== 'assessed') return;
        expect(result.profile.primaryDosha).toBe('kapha');
        expect(result.profile.scores.kapha).toBeGreaterThan(55);
        // 41+ = moderate or worse
        expect(result.profile.imbalanceSeverity).toBeGreaterThanOrEqual(41);
    });

    it('measures severity from Prakriti, so a Vata type with Kapha signals deviates more', () => {
        const balanced = assessVikriti(kaphaSignals);
        const vataType = assessVikriti(kaphaSignals, { vata: 60, pitta: 25, kapha: 15 });
        expect(vataType.imbalanceSeverity).toBeGreaterThan(balanced.imbalanceSeverity);
    });

    it('is more severe than the mild case', () => {
        const mild = assessVikriti(vikritiData({
            lifestyle: { stressLevel: 'high' },
            symptoms: { mental: ['anxiety'] }
        }));
        const strong = assessVikriti(kaphaSignals);
        expect(strong.imbalanceSeverity).toBeGreaterThan(mild.imbalanceSeverity);
    });
});
