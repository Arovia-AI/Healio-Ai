/**
 * Ayurveda Module - Central Export
 * 
 * Exports all Ayurvedic assessment functionality
 */

// Core Types
export * from './types';

// Prakriti (Birth Constitution)
export {
    assessPrakriti,
    scorePrakritiAnswers,
    determinePrakritiType,
    type PrakritiQuestionnaireData,
    type PrakritiAnswers,
    type PrakritiQuestionnaireScore
} from './prakriti/prakritiEngine';

// Vikriti (Current Imbalance)
export {
    assessVikriti,
    evaluateVikriti,
    getSeasonalGuidance,
    MIN_VIKRITI_SIGNALS,
    BALANCED_BASELINE,
    type VikritiAssessmentData,
    type VikritiEvaluation,
    evaluateVikritiSignals,
    type VikritiSignalEvaluation,
    type VikritiSeason
} from './vikriti/vikritiEngine';

// Agni (Digestive Fire)
export {
    assessAgni,
    type AgniAssessmentData
} from './agni/agniAssessment';

// Doshic Analysis
export {
    analyzeDoshicHealth,
    generateBalancingPlan
} from './analysis/doshicAnalysis';
