import React, { createContext, useContext, useRef, useCallback, useMemo, ReactNode } from 'react';
import { ScrollView } from 'react-native';

interface ScrollToTopContextType {
  registerScrollRef: (routeName: string, ref: React.RefObject<ScrollView | null>) => void;
  registerScrollPosition: (routeName: string, y: number) => void;
  scrollToTop: (routeName: string) => void;
}

const ScrollToTopContext = createContext<ScrollToTopContextType | undefined>(undefined);

export function ScrollToTopProvider({ children }: { children: ReactNode }) {
  const scrollRefs = useRef<Map<string, React.RefObject<ScrollView | null>>>(new Map());
  const scrollPositions = useRef<Map<string, number>>(new Map());

  const registerScrollRef = useCallback((routeName: string, ref: React.RefObject<ScrollView | null>) => {
    scrollRefs.current.set(routeName, ref);
  }, []);

  const registerScrollPosition = useCallback((routeName: string, y: number) => {
    scrollPositions.current.set(routeName, y);
  }, []);

  const scrollToTop = useCallback((routeName: string) => {
    const ref = scrollRefs.current.get(routeName);
    if (!ref?.current) return;
    
    const scrollY = scrollPositions.current.get(routeName) ?? 0;
    
    // Only scroll if user is scrolled down (more than 5px to account for small movements)
    if (scrollY > 5) {
      ref.current.scrollTo({ y: 0, animated: true });
      scrollPositions.current.set(routeName, 0);
    }
  }, []);

  const value = useMemo(
    () => ({ registerScrollRef, registerScrollPosition, scrollToTop }),
    [registerScrollRef, registerScrollPosition, scrollToTop]
  );

  return (
    <ScrollToTopContext.Provider value={value}>
      {children}
    </ScrollToTopContext.Provider>
  );
}

export function useScrollToTop() {
  const context = useContext(ScrollToTopContext);
  if (!context) {
    throw new Error('useScrollToTop must be used within ScrollToTopProvider');
  }
  return context;
}

