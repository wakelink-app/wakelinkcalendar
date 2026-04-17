import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../utils/supabase';

const ONBOARDING_GUIDE_STEP_KEY = 'onboarding_guide_step';

export type OnboardingGuideStep = 'profile' | 'licenses' | 'home' | 'action_banner' | 'acknowledgment' | 'done';

interface OnboardingGuideContextValue {
  step: OnboardingGuideStep | null;
  setStep: (step: OnboardingGuideStep) => void;
  advanceStep: () => void;
  dismissGuide: () => void;
  shouldShowGuide: boolean;
  fromOnboarding: boolean;
  setFromOnboarding: (v: boolean) => void;
}

const OnboardingGuideContext = createContext<OnboardingGuideContextValue | null>(null);

export function OnboardingGuideProvider({ children }: { children: React.ReactNode }) {
  const [step, setStepState] = useState<OnboardingGuideStep | null>(null);
  const [shouldShowGuide, setShouldShowGuide] = useState(false);
  const [fromOnboarding, setFromOnboarding] = useState(false);

  const setStep = useCallback(async (s: OnboardingGuideStep) => {
    setStepState(s);
    await AsyncStorage.setItem(ONBOARDING_GUIDE_STEP_KEY, s);
    setShouldShowGuide(s !== 'done');
  }, []);

  const advanceStep = useCallback(async () => {
    setStepState((prev) => {
      const next: OnboardingGuideStep =
        prev === 'profile' ? 'licenses' :
        prev === 'licenses' ? 'action_banner' :
        prev === 'home' ? 'action_banner' :
        prev === 'action_banner' ? 'acknowledgment' :
        prev === 'acknowledgment' ? 'done' : 'done';
      AsyncStorage.setItem(ONBOARDING_GUIDE_STEP_KEY, next);
      setShouldShowGuide(next !== 'done');
      return next;
    });
  }, []);

  const dismissGuide = useCallback(async () => {
    setStepState('done');
    setShouldShowGuide(false);
    setFromOnboarding(false);
    await AsyncStorage.setItem(ONBOARDING_GUIDE_STEP_KEY, 'done');
    await AsyncStorage.removeItem('fromOnboarding');
  }, []);

  // Load step on mount
  useEffect(() => {
    const load = async () => {
      const stored = await AsyncStorage.getItem(ONBOARDING_GUIDE_STEP_KEY);
      const fromOb = await AsyncStorage.getItem('fromOnboarding');
      if (fromOb === 'true') {
        setFromOnboarding(true);
        setStepState('profile');
        setShouldShowGuide(true);
        await AsyncStorage.setItem(ONBOARDING_GUIDE_STEP_KEY, 'profile');
        return;
      }
      if (stored && stored !== 'done') {
        // 'home' step removed - treat as action_banner
        const step = stored === 'home' ? 'action_banner' : (stored as OnboardingGuideStep);
        setStepState(step as OnboardingGuideStep);
        setShouldShowGuide(true);
        if (stored === 'home') AsyncStorage.setItem(ONBOARDING_GUIDE_STEP_KEY, 'action_banner');
      } else {
        setStepState(null);
        setShouldShowGuide(false);
      }
    };
    load();
  }, []);

  // When user signs in, advance from profile to licenses
  useEffect(() => {
    const sub = supabase.auth.onAuthStateChange((_event, session) => {
      if (session && step === 'profile') {
        setStep('licenses');
      }
    });
    return () => sub.data.subscription.unsubscribe();
  }, [step, setStep]);

  // Don't auto-advance here - overlay handles it only when on profile (prevents advancing while on settings)

  const value: OnboardingGuideContextValue = {
    step,
    setStep,
    advanceStep,
    dismissGuide,
    shouldShowGuide,
    fromOnboarding,
    setFromOnboarding,
  };

  return (
    <OnboardingGuideContext.Provider value={value}>
      {children}
    </OnboardingGuideContext.Provider>
  );
}

export function useOnboardingGuide() {
  const ctx = useContext(OnboardingGuideContext);
  return ctx;
}
