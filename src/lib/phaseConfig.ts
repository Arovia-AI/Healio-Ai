// PHASE 1 FEATURE FLAG SYSTEM
// ============================
// This config controls which features are visible in the app.
// Phase 1 = lean homeopathy consultation tool only.
// To enable Phase 2 features, flip the relevant boolean to `true`.

export const PHASE_CONFIG = {
    // Navigation & Sections
    showHealthSync: true,           // Wearables & Apple Health / Google Health Connect integration
    showLearnSection: true,         // Phase 2 — enabled: myth checks, evidence guide, seasonal care, safety notes done
    showWellnessSection: false,     // Phase 2 — disabled for now
    showVideoConsult: false,        // Phase 2
    showDoctorMarketplace: false,   // Phase 2
    showFamilyProfiles: false,      // Phase 2 — disabled for now
    showPathway: false,             // Phase 2
    showInbox: false,               // Phase 2
    showPatientAnalytics: false,    // Phase 2
    showVideos: false,              // Phase 2

    // Dashboard Widgets
    showDoshaWidgets: true,        // Phase 2 — Prakriti/Vikriti/Dosha
    showDailyTipCard: true,         // Phase 2 — enabled: 32 content cards available
    showPainTrend: false,           // Phase 2
    showAppointments: false,        // Phase 2

    // Diagnosis Card
    showBookDoctor: false,          // Phase 2
    showModernMedicine: false,      // Phase 2
    showAyurveda: false,            // Phase 2
    showYogaExercise: false,        // Phase 2
    showVideoContent: false,        // Phase 2
    showClinicalScores: false,      // Phase 2 — ICD-10, Wells Score, HEART Score

    // Onboarding
    showExtendedOnboarding: false,  // Phase 2 — Steps 2-7 (vitals, family, safety, etc.)
    showPrakritiAssessment: true,  // Phase 2

    // Doctor Portal
    showDoctorPortal: false,        // Phase 2

    // Admin
    showAdminPanel: false,          // Phase 2 (keep code, hide access)
};
