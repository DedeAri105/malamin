/**
 * Alias entry point for the onboarding wizard. The implementation lives in
 * `OnboardingWizard.tsx` (the file App.tsx wires); this module simply
 * re-exports it under the `OnboardingScreen` name so either import works.
 */
export {
  OnboardingWizard,
  OnboardingWizard as OnboardingScreen,
  type OnboardingProgressState,
  type OnboardingStep,
  type OnboardingWizardProps
} from "./OnboardingWizard";
