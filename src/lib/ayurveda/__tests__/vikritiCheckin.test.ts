import { describe, it, expect } from 'vitest';
import {
    evaluateVikriti,
    evaluateVikritiSignals,
    type VikritiAssessmentData
} from '../vikriti/vikritiEngine';
import {
    CHECKIN_ANSWER_POINTS,
    buildCheckinWearableSummary,
    calculateCurrentBalance,
    collectCheckinSignals,
    describeBalance,
    getCheckinQuestions,
    getSeasonForDate,
    hasStressHint,
    parseCheckinAnswers,
    parseWearableSummary,
    scoreSingleCheckin,
    type CheckinAnswers,
    type CheckinRecord,
    type CheckinWearableSummary
} from '../vikriti/vikritiCheckin';

const NOW = new Date('2026-12-17T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const PITTA_PRAKRITI = { vata: 30, pitta: 50, kapha: 20 };

function daysAgo(days: number): string {
    return new Date(NOW.getTime() - days * DAY).toISOString();
}

function checkin(days: number, answers: CheckinAnswers, wearable: CheckinWearableSummary | null = null): CheckinRecord {
    return { createdAt: daysAgo(days), kind: 'weekly', answers, wearableSummary: wearable };
}

const ALL_BALANCED: CheckinAnswers = { digestion: 0, bowels: 0, appetite: 0, energy: 0, mood: 0, skin: 0 };
const ALL_PITTA: CheckinAnswers = { digestion: 2, bowels: 2, appetite: 2, energy: 2, mood: 2, skin: 2 };

describe('evaluateVikritiSignals (engine addition)', () => {
    it('gives no verdict below the minimum signal count', () => {
        const result = evaluateVikritiSignals({ vata: 10, pitta: 0, kapha: 0 }, 1, PITTA_PRAKRITI, 'winter');
        expect(result.status).toBe('insufficient-signals');
        if (result.status === 'insufficient-signals') expect(result.baseline).toEqual(PITTA_PRAKRITI);
    });

    it('matches evaluateVikriti for the same signals', () => {
        // poor sleep (vata 15) + anxiety (vata 12) = 2 signals, 27 vata points
        const data: VikritiAssessmentData = {
            lifestyle: { sleepQuality: 'poor-irregular', sleepDuration: '6-8hrs', exerciseFrequency: 'regular-moderate', stressLevel: 'low', workType: 'moderate-activity' },
            diet: { mealRegularity: 'mostly-regular', predominantTastes: [], foodTemperature: 'mixed', eatingSpeed: 'moderate', lateNightEating: 'occasional' },
            symptoms: { digestive: [], physical: [], mental: ['anxiety'], skin: [], sleep: [] },
            recentConditions: [],
            environment: { currentSeason: 'summer', climate: 'moderate', location: { lat: 0, lon: 0 } }
        };
        const fromData = evaluateVikriti(data, PITTA_PRAKRITI);
        const fromSignals = evaluateVikritiSignals({ vata: 27, pitta: 0, kapha: 0 }, 2, PITTA_PRAKRITI, 'summer');

        expect(fromData.status).toBe('assessed');
        expect(fromSignals.status).toBe('assessed');
        if (fromData.status === 'assessed' && fromSignals.status === 'assessed') {
            expect(fromSignals.scores).toEqual(fromData.profile.scores);
            expect(fromSignals.imbalanceSeverity).toBe(fromData.profile.imbalanceSeverity);
            expect(fromSignals.primaryDosha).toBe(fromData.profile.primaryDosha);
        }
    });
});

describe('check-in questions', () => {
    it('asks 6 weekly questions with a wearable, 7 without, and 2 daily', () => {
        expect(getCheckinQuestions('weekly', true).map((q) => q.id)).toEqual(['digestion', 'bowels', 'appetite', 'energy', 'mood', 'skin']);
        expect(getCheckinQuestions('weekly', false).map((q) => q.id)).toContain('sleep');
        expect(getCheckinQuestions('weekly', false)).toHaveLength(7);
        expect(getCheckinQuestions('daily', false).map((q) => q.id)).toEqual(['digestion', 'mood']);
    });

    it('has 4 options for every question', () => {
        for (const q of getCheckinQuestions('weekly', false)) expect(q.options).toHaveLength(4);
    });
});

describe('collectCheckinSignals', () => {
    it('ignores balanced answers', () => {
        expect(collectCheckinSignals(ALL_BALANCED, null)).toEqual({ points: { vata: 0, pitta: 0, kapha: 0 }, signalCount: 0 });
    });

    it('counts every non-balanced answer, including skin and appetite', () => {
        const { points, signalCount } = collectCheckinSignals({ digestion: 1, bowels: 1, appetite: 2, skin: 3 }, null);
        expect(signalCount).toBe(4);
        expect(points).toEqual({ vata: 2 * CHECKIN_ANSWER_POINTS, pitta: CHECKIN_ANSWER_POINTS, kapha: CHECKIN_ANSWER_POINTS });
    });

    it('turns wearable readings into lifestyle signals', () => {
        const { points, signalCount } = collectCheckinSignals({}, { sleepHours: 5, sleepScore: 50, steps: 2000 });
        expect(signalCount).toBe(3);
        expect(points).toEqual({ vata: 25, pitta: 0, kapha: 12 });
    });

    it('only counts the stress hint when the user confirms it', () => {
        const stressed = { hrvMs: 20 };
        expect(hasStressHint(stressed)).toBe(true);
        expect(collectCheckinSignals({}, stressed).signalCount).toBe(0);
        expect(collectCheckinSignals({}, { ...stressed, stressConfirmed: false }).signalCount).toBe(0);
        expect(collectCheckinSignals({}, { ...stressed, stressConfirmed: true }).points).toEqual({ vata: 15, pitta: 10, kapha: 0 });
    });
});

describe('buildCheckinWearableSummary', () => {
    it('returns null without a connected wearable', () => {
        expect(buildCheckinWearableSummary({ steps: 5000 }, false)).toBeNull();
    });

    it('copies only the readings the check-in uses', () => {
        expect(buildCheckinWearableSummary({ steps: 5000, sleepScore: 80, bloodOxygenSpO2: 98 }, true)).toEqual({ steps: 5000, sleepScore: 80 });
    });
});

describe('scoreSingleCheckin', () => {
    it('is null when everything is balanced', () => {
        expect(scoreSingleCheckin(ALL_BALANCED, null, PITTA_PRAKRITI, NOW)).toBeNull();
    });

    it('scores a check-in with enough signals', () => {
        const scores = scoreSingleCheckin(ALL_PITTA, null, PITTA_PRAKRITI, NOW);
        expect(scores).not.toBeNull();
        expect(scores!.pitta).toBeGreaterThan(PITTA_PRAKRITI.pitta);
    });
});

describe('calculateCurrentBalance', () => {
    it('reports no check-ins with a reminder', () => {
        expect(calculateCurrentBalance([], PITTA_PRAKRITI, NOW)).toEqual({ status: 'no-checkins', reminderDue: true });
    });

    it('gives no verdict with only one check-in', () => {
        const result = calculateCurrentBalance([checkin(1, ALL_PITTA)], PITTA_PRAKRITI, NOW);
        expect(result.status).toBe('too-few-checkins');
    });

    it('shows Pitta above its natural level after two Pitta check-ins', () => {
        const result = calculateCurrentBalance([checkin(1, ALL_PITTA), checkin(5, ALL_PITTA)], PITTA_PRAKRITI, NOW);
        expect(result.status).toBe('ready');
        if (result.status !== 'ready') return;
        expect(result.baseline).toEqual(PITTA_PRAKRITI);
        expect(result.raisedDosha).toBe('pitta');
        expect(describeBalance(result.raisedDosha)).toBe('Pitta is above your natural level.');
        expect(result.checkinCount).toBe(2);
        expect(result.daysSinceLast).toBe(1);
        expect(result.outdated).toBe(false);
        expect(result.reminderDue).toBe(false);
    });

    it('stays at the natural level when every check-in is balanced', () => {
        const result = calculateCurrentBalance([checkin(1, ALL_BALANCED), checkin(3, ALL_BALANCED)], PITTA_PRAKRITI, NOW);
        expect(result.status).toBe('ready');
        if (result.status !== 'ready') return;
        expect(result.scores).toEqual(PITTA_PRAKRITI);
        expect(result.raisedDosha).toBeNull();
        expect(describeBalance(null)).toBe("You're close to your natural balance.");
    });

    it('uses 33/33/33 when there is no Prakriti', () => {
        const result = calculateCurrentBalance([checkin(1, ALL_BALANCED), checkin(2, ALL_BALANCED)], undefined, NOW);
        if (result.status !== 'ready') throw new Error('expected ready');
        expect(result.baseline).toEqual({ vata: 33, pitta: 33, kapha: 33 });
    });

    it('weights recent check-ins more', () => {
        const recentVata: CheckinAnswers = { digestion: 1, bowels: 1, appetite: 1, energy: 1, mood: 1, skin: 1 };
        const recentFirst = calculateCurrentBalance([checkin(0, recentVata), checkin(12, ALL_PITTA)], undefined, NOW);
        const recentLast = calculateCurrentBalance([checkin(0, ALL_PITTA), checkin(12, recentVata)], undefined, NOW);
        if (recentFirst.status !== 'ready' || recentLast.status !== 'ready') throw new Error('expected ready');
        expect(recentFirst.scores.vata).toBeGreaterThan(recentFirst.scores.pitta);
        expect(recentLast.scores.pitta).toBeGreaterThan(recentLast.scores.vata);
    });

    it('only uses the 14 days up to the latest check-in', () => {
        const result = calculateCurrentBalance([checkin(1, ALL_PITTA), checkin(20, ALL_PITTA)], PITTA_PRAKRITI, NOW);
        expect(result.status).toBe('too-few-checkins');
        if (result.status === 'too-few-checkins') expect(result.checkinCount).toBe(1);
    });

    it('marks old results outdated and due a reminder', () => {
        const result = calculateCurrentBalance([checkin(16, ALL_PITTA), checkin(18, ALL_PITTA)], PITTA_PRAKRITI, NOW);
        if (result.status !== 'ready') throw new Error('expected ready');
        expect(result.outdated).toBe(true);
        expect(result.reminderDue).toBe(true);
    });

    it('reminds after 7 days but is not outdated until 14', () => {
        const result = calculateCurrentBalance([checkin(8, ALL_PITTA), checkin(10, ALL_PITTA)], PITTA_PRAKRITI, NOW);
        if (result.status !== 'ready') throw new Error('expected ready');
        expect(result.reminderDue).toBe(true);
        expect(result.outdated).toBe(false);
    });
});

describe('parsing stored rows', () => {
    it('drops unknown questions and bad option indexes', () => {
        expect(parseCheckinAnswers({ digestion: 1, mood: 7, nope: 1, skin: 'x' })).toEqual({ digestion: 1 });
        expect(parseCheckinAnswers(null)).toEqual({});
    });

    it('keeps only numeric wearable readings', () => {
        expect(parseWearableSummary({ steps: 4000, sleepScore: 'bad', stressConfirmed: true })).toEqual({ steps: 4000, stressConfirmed: true });
        expect(parseWearableSummary('nope')).toBeNull();
    });
});

describe('getSeasonForDate', () => {
    it('uses the same month split as the rest of the app', () => {
        expect(getSeasonForDate(new Date(2026, 11, 17))).toBe('winter');
        expect(getSeasonForDate(new Date(2026, 3, 1))).toBe('spring');
        expect(getSeasonForDate(new Date(2026, 7, 1))).toBe('monsoon');
    });
});
