/**
 * Vikriti Engine (Current Doshic Imbalance Assessment)
 * 
 * Vikriti is DYNAMIC - changes with lifestyle, season, stress
 * Uses current symptoms, habits, and environmental factors
 */

import {
    VikritiProfile,
    DoshaScores,
    DoshaType,
    SeasonalDoshicInfluence
} from '../types';

/**
 * Vikriti Assessment Data
 * ONLY current state - lifestyle, symptoms, stress
 */
export interface VikritiAssessmentData {
    // CURRENT LIFESTYLE
    lifestyle: {
        sleepQuality: 'poor-irregular' | 'moderate' | 'good-regular';
        sleepDuration: 'less-than-6hrs' | '6-8hrs' | 'more-than-8hrs';
        exerciseFrequency: 'none' | 'occasional' | 'regular-moderate' | 'intense-daily';
        stressLevel: 'low' | 'moderate' | 'high' | 'severe';
        workType: 'sedentary' | 'moderate-activity' | 'physical-labor';
    };

    // CURRENT DIET PATTERNS
    diet: {
        mealRegularity: 'irregular-skips-meals' | 'mostly-regular' | 'very-regular';
        predominantTastes: Array<'sweet' | 'sour' | 'salty' | 'pungent' | 'bitter' | 'astringent'>;
        foodTemperature: 'mostly-cold-raw' | 'mixed' | 'mostly-warm-cooked';
        eatingSpeed: 'very-fast' | 'moderate' | 'slow-mindful';
        lateNightEating: 'frequent' | 'occasional' | 'rare';
    };

    // CURRENT SYMPTOMS (Recent 2 weeks)
    symptoms: {
        digestive: string[];      // gas, bloating, constipation, loose stools, acidity
        physical: string[];       // fatigue, restlessness, heaviness, coldness, heat
        mental: string[];         // anxiety, irritability, lethargy, brain fog
        skin: string[];           // dryness, oiliness, rashes, inflammation
        sleep: string[];          // insomnia, waking up, oversleeping
    };

    // RECENT CONDITIONS (Past 3 months)
    recentConditions: string[]; // IDs of diagnosed conditions

    // CURRENT ENVIRONMENTAL FACTORS
    environment: {
        currentSeason: 'spring' | 'summer' | 'monsoon' | 'autumn' | 'winter';
        climate: 'cold-dry' | 'hot-dry' | 'hot-humid' | 'cool-humid' | 'moderate';
        location: {
            lat: number;
            lon: number;
        };
    };
}

/**
 * Seasonal Dosha Influences (Ritucharya)
 * Based on classical Ayurvedic seasonal science
 */
const RITUCHARYA: Record<string, SeasonalDoshicInfluence> = {
    spring: {
        season: 'vasanta',
        westernSeason: 'spring',
        doshaAccumulation: 'kapha',
        doshaProvocation: 'kapha', // Accumulated winter Kapha liquefies
        doshaAlleviation: 'pitta',
        seasonalGuidance: {
            emphasize: ['Light foods', 'Bitter greens', 'Barley', 'Honey', 'Fasting'],
            avoid: ['Heavy dairy', 'Fried foods', 'Sweets', 'Daytime sleep'],
            herbs: ['Turmeric', 'Ginger', 'Triphala', 'Trikatu']
        }
    },

    summer: {
        season: 'grishma',
        westernSeason: 'summer',
        doshaAccumulation: 'vata',
        doshaProvocation: 'pitta', // Heat aggravates Pitta
        doshaAlleviation: 'kapha',
        seasonalGuidance: {
            emphasize: ['Cool foods', 'Sweet fruits', 'Coconut water', 'Ghee', 'Cucumber'],
            avoid: ['Spicy foods', 'Sour/fermented', 'Alcohol', 'Hot spices', 'Excessive sun'],
            herbs: ['Aloe Vera', 'Coriander', 'Fennel', 'Mint', 'Sandalwood']
        }
    },

    monsoon: {
        season: 'varsha',
        westernSeason: 'monsoon',
        doshaAccumulation: 'vata',
        doshaProvocation: 'vata', // Humidity + cold aggravate Vata
        doshaAlleviation: 'pitta',
        seasonalGuidance: {
            emphasize: ['Warm cooked foods', 'Soups', 'Ginger tea', 'Easily digestible meals'],
            avoid: ['Raw foods', 'Cold drinks', 'Heavy foods', 'Leafy vegetables'],
            herbs: ['Ginger', 'Black pepper', 'Cumin', 'Asafoetida']
        }
    },

    autumn: {
        season: 'sharad',
        westernSeason: 'autumn',
        doshaAccumulation: 'pitta',
        doshaProvocation: 'pitta', // Summer heat manifests as Pitta
        doshaAlleviation: 'vata',
        seasonalGuidance: {
            emphasize: ['Bitter foods', 'Ghee', 'Sweet rice', 'Cooling herbs'],
            avoid: ['Sour/salty/spicy', 'Yogurt', 'Mustard oil'],
            herbs: ['Neem', 'Amalaki', 'Shatavari', 'Guduchi']
        }
    },

    winter: {
        season: 'hemanta',
        westernSeason: 'early-winter',
        doshaAccumulation: 'kapha',
        doshaProvocation: 'vata', // Cold and dryness
        doshaAlleviation: 'pitta',
        seasonalGuidance: {
            emphasize: ['Oily/heavy foods', 'Warming spices', 'Ghee', 'Sesame oil'],
            avoid: ['Cold foods', 'Raw foods', 'Excessive fasting'],
            herbs: ['Ashwagandha', 'Bala', 'Shatavari', 'Gokshura']
        }
    }
};

/**
 * Minimum number of personal signals (lifestyle, diet, symptoms) needed
 * before a Vikriti verdict is given. Season alone is never a signal.
 */
export const MIN_VIKRITI_SIGNALS = 2;

/** Baseline used when the user has no Prakriti on file. */
export const BALANCED_BASELINE: DoshaScores = { vata: 100 / 3, pitta: 100 / 3, kapha: 100 / 3 };

/**
 * How many signal points the Prakriti baseline is worth. Signals are added
 * on top of it, so 100 signal points for one dosha roughly doubles its share.
 */
const BASELINE_MASS = 100;

export type VikritiEvaluation =
    | {
        status: 'insufficient-signals';
        signalCount: number;
        minSignals: number;
        baseline: DoshaScores;
    }
    | {
        status: 'assessed';
        signalCount: number;
        profile: VikritiProfile;
    };

/**
 * Evaluate Vikriti against the user's Prakriti.
 * Returns no verdict ('insufficient-signals') when there are fewer than
 * MIN_VIKRITI_SIGNALS personal signals.
 * @param prakriti The user's Prakriti percentages; 33/33/33 if omitted.
 */
export function evaluateVikriti(
    data: VikritiAssessmentData,
    prakriti?: DoshaScores
): VikritiEvaluation {
    const baseline = normalizeBaseline(prakriti);
    const { signalCount } = collectVikritiSignals(data);

    if (signalCount < MIN_VIKRITI_SIGNALS) {
        return {
            status: 'insufficient-signals',
            signalCount,
            minSignals: MIN_VIKRITI_SIGNALS,
            baseline: roundScores(baseline)
        };
    }

    return { status: 'assessed', signalCount, profile: assessVikriti(data, prakriti) };
}

/**
 * Assess Vikriti (Current Doshic State)
 * Scores start from the user's Prakriti (or 33/33/33) and signals are added
 * on top; severity measures how far the result has moved from Prakriti.
 * Always returns a profile; with too few signals it equals the baseline with
 * severity 0. Use evaluateVikriti() when "no verdict" must be distinguishable.
 * @param data Current lifestyle, diet, symptoms, environment
 * @param prakriti The user's Prakriti percentages; 33/33/33 if omitted.
 * @returns Current dosha imbalance profile
 */
export function assessVikriti(data: VikritiAssessmentData, prakriti?: DoshaScores): VikritiProfile {
    const baseline = normalizeBaseline(prakriti);

    // Calculate dosha scores from current factors, on top of the baseline
    const exactScores = calculateVikritiScores(data, baseline);
    const scores = roundScores(exactScores);

    // Determine primary and secondary doshas
    const sorted = Object.entries(scores)
        .sort(([, a], [, b]) => b - a) as [DoshaType, number][];

    const primaryDosha = sorted[0][0];
    const secondaryDosha = sorted[1][1] > 25 ? sorted[1][0] : undefined;

    // Calculate imbalance severity (deviation from Prakriti)
    const imbalanceSeverity = calculateImbalanceSeverity(exactScores, baseline);

    // Identify contributing factors
    const factors = identifyContributingFactors(data, primaryDosha);

    // Extract current symptoms
    const symptoms = extractSymptoms(data);

    return {
        primaryDosha,
        secondaryDosha,
        scores,
        contributingFactors: factors,
        imbalanceSeverity,
        assessedAt: new Date(),
        symptoms
    };
}

/**
 * Collect raw dosha points from personal signals (lifestyle, diet, symptoms).
 * signalCount counts each rule that fired; season is not included.
 */
function collectVikritiSignals(data: VikritiAssessmentData): { points: DoshaScores; signalCount: number } {
    const points: DoshaScores = { vata: 0, pitta: 0, kapha: 0 };
    let signalCount = 0;
    const add = (delta: Partial<DoshaScores>) => {
        points.vata += delta.vata ?? 0;
        points.pitta += delta.pitta ?? 0;
        points.kapha += delta.kapha ?? 0;
        signalCount++;
    };

    // LIFESTYLE FACTORS

    // Sleep quality (irregular/poor = Vata)
    if (data.lifestyle.sleepQuality === 'poor-irregular') add({ vata: 15 });
    if (data.lifestyle.sleepDuration === 'less-than-6hrs') add({ vata: 10 });
    if (data.lifestyle.sleepDuration === 'more-than-8hrs') add({ kapha: 10 });

    // Exercise (none = Kapha, intense = Vata/Pitta)
    if (data.lifestyle.exerciseFrequency === 'none') add({ kapha: 12 });
    if (data.lifestyle.exerciseFrequency === 'intense-daily') add({ vata: 8, pitta: 8 });

    // Stress (Vata/Pitta)
    if (data.lifestyle.stressLevel === 'high' || data.lifestyle.stressLevel === 'severe') {
        add({ vata: 15, pitta: 10 });
    }

    // DIET FACTORS

    // Meal irregularity (Vata)
    if (data.diet.mealRegularity === 'irregular-skips-meals') add({ vata: 12 });

    // Predominant tastes (counted together as one signal)
    if (data.diet.predominantTastes.length > 0) {
        const tastePoints: DoshaScores = { vata: 0, pitta: 0, kapha: 0 };
        data.diet.predominantTastes.forEach(taste => {
            switch (taste) {
                case 'sweet':
                    tastePoints.kapha += 3;
                    break;
                case 'sour':
                case 'salty':
                    tastePoints.pitta += 4;
                    break;
                case 'pungent':
                    tastePoints.pitta += 5;
                    tastePoints.vata += 3;
                    break;
                case 'bitter':
                case 'astringent':
                    tastePoints.vata += 4;
                    break;
            }
        });
        add(tastePoints);
    }

    // Food temperature (cold/raw = Vata)
    if (data.diet.foodTemperature === 'mostly-cold-raw') add({ vata: 10 });

    // Eating speed (fast = Vata/Pitta)
    if (data.diet.eatingSpeed === 'very-fast') add({ vata: 8, pitta: 6 });

    // Late night eating (Kapha/Pitta)
    if (data.diet.lateNightEating === 'frequent') add({ kapha: 10, pitta: 8 });

    // SYMPTOMS

    // Digestive symptoms
    const { digestive, physical, mental } = data.symptoms;
    if (digestive.includes('constipation') || digestive.includes('gas')) add({ vata: 10 });
    if (digestive.includes('loose-stools') || digestive.includes('acidity')) add({ pitta: 10 });
    if (digestive.includes('heaviness') || digestive.includes('bloating')) add({ kapha: 8 });

    // Physical symptoms
    if (physical.includes('restlessness') || physical.includes('coldness')) add({ vata: 8 });
    if (physical.includes('heat') || physical.includes('inflammation')) add({ pitta: 10 });
    if (physical.includes('heaviness') || physical.includes('lethargy')) add({ kapha: 10 });

    // Mental symptoms
    if (mental.includes('anxiety') || mental.includes('fear')) add({ vata: 12 });
    if (mental.includes('irritability') || mental.includes('anger')) add({ pitta: 12 });
    if (mental.includes('lethargy') || mental.includes('depression')) add({ kapha: 10 });

    return { points, signalCount };
}

/**
 * Calculate Vikriti dosha percentages (unrounded): the Prakriti baseline plus
 * current signals. With fewer than MIN_VIKRITI_SIGNALS signals the baseline is
 * returned unchanged, so season alone cannot create an imbalance.
 */
function calculateVikritiScores(data: VikritiAssessmentData, baseline: DoshaScores): DoshaScores {
    const { points, signalCount } = collectVikritiSignals(data);
    return combineSignalsWithBaseline(points, signalCount, baseline, data.environment.currentSeason);
}

export type VikritiSeason = VikritiAssessmentData['environment']['currentSeason'];

export type VikritiSignalEvaluation =
    | {
        status: 'insufficient-signals';
        signalCount: number;
        minSignals: number;
        baseline: DoshaScores;
    }
    | {
        status: 'assessed';
        signalCount: number;
        /** Rounded percentages (0-100) */
        scores: DoshaScores;
        /** 0-100 deviation from Prakriti, same scale as assessVikriti() */
        imbalanceSeverity: number;
        primaryDosha: DoshaType;
    };

/**
 * Evaluate Vikriti from dosha signal points that were collected elsewhere
 * (for example the Health Sync check-in). Uses the same baseline, minimum
 * signal count, seasonal amplification and severity as evaluateVikriti().
 * @param points Signal points per dosha
 * @param signalCount How many signals produced those points
 * @param prakriti The user's Prakriti percentages; 33/33/33 if omitted.
 * @param season Current season; adds the season's dosha only when assessed.
 */
export function evaluateVikritiSignals(
    points: DoshaScores,
    signalCount: number,
    prakriti?: DoshaScores,
    season?: VikritiSeason
): VikritiSignalEvaluation {
    const baseline = normalizeBaseline(prakriti);

    if (signalCount < MIN_VIKRITI_SIGNALS) {
        return {
            status: 'insufficient-signals',
            signalCount,
            minSignals: MIN_VIKRITI_SIGNALS,
            baseline: roundScores(baseline)
        };
    }

    const exactScores = combineSignalsWithBaseline({ ...points }, signalCount, baseline, season);
    const scores = roundScores(exactScores);
    const primaryDosha = (Object.entries(scores) as [DoshaType, number][])
        .sort(([, a], [, b]) => b - a)[0][0];

    return {
        status: 'assessed',
        signalCount,
        scores,
        imbalanceSeverity: calculateImbalanceSeverity(exactScores, baseline),
        primaryDosha
    };
}

/**
 * Add signal points on top of the Prakriti baseline and convert to
 * percentages (unrounded). Returns the baseline unchanged when there are
 * fewer than MIN_VIKRITI_SIGNALS signals.
 */
function combineSignalsWithBaseline(
    points: DoshaScores,
    signalCount: number,
    baseline: DoshaScores,
    season?: VikritiSeason
): DoshaScores {
    if (signalCount < MIN_VIKRITI_SIGNALS) {
        return { ...baseline };
    }

    // SEASONAL INFLUENCE (only amplifies an imbalance that signals already show)
    const seasonalInfluence = season ? RITUCHARYA[season] : undefined;
    if (seasonalInfluence) {
        points[seasonalInfluence.doshaProvocation] += 15;
    }

    const combined: DoshaScores = {
        vata: (baseline.vata / 100) * BASELINE_MASS + points.vata,
        pitta: (baseline.pitta / 100) * BASELINE_MASS + points.pitta,
        kapha: (baseline.kapha / 100) * BASELINE_MASS + points.kapha
    };
    const total = combined.vata + combined.pitta + combined.kapha;
    return {
        vata: (combined.vata / total) * 100,
        pitta: (combined.pitta / total) * 100,
        kapha: (combined.kapha / total) * 100
    };
}

/**
 * Calculate imbalance severity (0-100) as deviation from Prakriti.
 * Deviation = share of dosha percentage that has moved away from the
 * baseline (half the summed absolute differences, 0-100); severity = deviation x 2.
 * Scale: 0-20 = balanced, 21-40 = mild, 41-60 = moderate, 61-80 = severe, 81-100 = critical
 */
function calculateImbalanceSeverity(scores: DoshaScores, baseline: DoshaScores): number {
    const deviation = (
        Math.abs(scores.vata - baseline.vata) +
        Math.abs(scores.pitta - baseline.pitta) +
        Math.abs(scores.kapha - baseline.kapha)
    ) / 2;
    return Math.min(100, Math.round(deviation * 2));
}

/**
 * Use the given Prakriti as a percentage baseline, or 33/33/33 when it is
 * missing or empty.
 */
function normalizeBaseline(prakriti?: DoshaScores): DoshaScores {
    if (!prakriti) return { ...BALANCED_BASELINE };
    const total = prakriti.vata + prakriti.pitta + prakriti.kapha;
    if (!(total > 0)) return { ...BALANCED_BASELINE };
    return {
        vata: (prakriti.vata / total) * 100,
        pitta: (prakriti.pitta / total) * 100,
        kapha: (prakriti.kapha / total) * 100
    };
}

function roundScores(scores: DoshaScores): DoshaScores {
    return {
        vata: Math.round(scores.vata),
        pitta: Math.round(scores.pitta),
        kapha: Math.round(scores.kapha)
    };
}

/**
 * Identify contributing factors to current imbalance
 */
function identifyContributingFactors(
    data: VikritiAssessmentData,
    primaryDosha: DoshaType
): VikritiProfile['contributingFactors'] {
    const factors: VikritiProfile['contributingFactors'] = {
        lifestyle: [],
        diet: [],
        seasonal: [],
        emotional: [],
        environmental: []
    };

    // Lifestyle factors
    if (data.lifestyle.sleepQuality === 'poor-irregular') {
        factors.lifestyle.push('Irregular sleep pattern');
    }
    if (data.lifestyle.stressLevel === 'high' || data.lifestyle.stressLevel === 'severe') {
        factors.lifestyle.push('High stress levels');
        factors.emotional.push('Chronic stress');
    }
    if (data.lifestyle.exerciseFrequency === 'none') {
        factors.lifestyle.push('Sedentary lifestyle');
    }

    // Diet factors
    if (data.diet.mealRegularity === 'irregular-skips-meals') {
        factors.diet.push('Irregular meal times');
    }
    if (data.diet.foodTemperature === 'mostly-cold-raw') {
        factors.diet.push('Excessive cold/raw foods');
    }
    if (data.diet.lateNightEating === 'frequent') {
        factors.diet.push('Late night eating');
    }

    // Seasonal factors
    const seasonalInfluence = RITUCHARYA[data.environment.currentSeason];
    if (seasonalInfluence && seasonalInfluence.doshaProvocation === primaryDosha) {
        factors.seasonal.push(`Current season (${seasonalInfluence.westernSeason}) aggravates ${primaryDosha}`);
    }

    return factors;
}

/**
 * Extract and categorize current symptoms
 */
function extractSymptoms(data: VikritiAssessmentData): string[] {
    const allSymptoms: string[] = [];

    Object.values(data.symptoms).forEach(categorySymptoms => {
        allSymptoms.push(...categorySymptoms);
    });

    return allSymptoms;
}

/**
 * Get seasonal recommendations for current season
 */
export function getSeasonalGuidance(season: string): SeasonalDoshicInfluence {
    return RITUCHARYA[season] || RITUCHARYA.spring;
}
