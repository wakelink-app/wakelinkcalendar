// Miami-inspired color palette and theme constants

/** Matches `ThemedAlertBanner` — use for all alert-style scrims + cards (modalOverlay, banner, etc.). */
const ALERT_BACKDROP = 'rgba(0, 0, 0, 0.64)';
const ALERT_CARD_BG = 'rgba(8, 14, 24, 0.9)';
const ALERT_CARD_BORDER = 'rgba(0, 180, 219, 0.55)';
const ALERT_CARD_SHADOW_OPACITY = 0.1;

export const Theme = {
  colors: {
    // Miami ocean blue gradients
    primaryBlue: '#00B4DB',
    secondaryBlue: '#0083B0',
    deepBlue: '#005C7A',
    neonBlue: '#00D4FF',
    lightBlue: '#7DD3FC',
    
    // Accents
    white: '#FFFFFF',
    lightGold: '#FFD700',
    softGold: '#FFE87C',
    
    // Glass effect
    glassWhite: 'rgba(0, 0, 0, 0.4)',
    glassBlue: 'rgba(0, 50, 70, 0.5)',
    glassBorder: 'rgba(255, 255, 255, 0.3)',
    glassOverlay: 'rgba(0, 0, 0, 0.35)',
    
    // Text
    textPrimary: '#FFFFFF',
    textSecondary: 'rgba(255, 255, 255, 0.8)',
    textTertiary: 'rgba(255, 255, 255, 0.6)',
    
    // Background - blue with slight cyan (less green, more blue)
    backgroundTinge: '#004466',
  },
  
  gradients: {
    miamiOcean: ['#005577', '#004466', '#003355'],
    miamiLight: ['#006688', '#005577', '#004466'],
    miamiNeon: ['#007799', '#005577', '#004466'],
  },
  
  spacing: {
    xs: 8,
    sm: 16,
    md: 24,
    lg: 32,
    xl: 40,
    xxl: 48,
  },
  
  typography: {
    h1: {
      fontSize: 42,
      fontWeight: '800' as const,
      lineHeight: 50,
      letterSpacing: -0.5,
    },
    h2: {
      fontSize: 32,
      fontWeight: '700' as const,
      lineHeight: 40,
      letterSpacing: -0.3,
    },
    body: {
      fontSize: 16,
      fontWeight: '400' as const,
      lineHeight: 24,
    },
    bodySmall: {
      fontSize: 14,
      fontWeight: '400' as const,
      lineHeight: 20,
    },
  },
  
  borderRadius: {
    sm: 12,
    md: 16,
    lg: 24,
    xl: 32,
    full: 9999,
  },
  
  shadows: {
    glass: {
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.15,
      shadowRadius: 24,
      elevation: 8,
    },
    button: {
      shadowColor: '#00B4DB',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.4,
      shadowRadius: 16,
      elevation: 12,
    },
  },

  /** Same scrim opacity as global `alert()` / ThemedAlertBanner backdrop. */
  alertBackdrop: ALERT_BACKDROP,
  /** Same surface as alert dialog card (ThemedAlertBanner). */
  alertCardBackground: ALERT_CARD_BG,
  alertCardBorder: ALERT_CARD_BORDER,
  alertCardShadowOpacity: ALERT_CARD_SHADOW_OPACITY,

  // Shared banner/modal styles - use across all banners and alert modals
  banner: {
    backgroundColor: ALERT_CARD_BG,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: ALERT_CARD_BORDER,
    padding: 32,
    marginHorizontal: 32,
    maxWidth: 340,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: ALERT_CARD_SHADOW_OPACITY,
    shadowRadius: 24,
    elevation: 8,
  },
  bannerTitle: {
    fontSize: 18,
    fontWeight: '800' as const,
    color: '#00B4DB',
    marginBottom: 16,
    textAlign: 'center' as const,
  },
  bannerText: {
    fontSize: 14,
    fontWeight: '500' as const,
    color: '#FFFFFF',
    textAlign: 'center' as const,
    lineHeight: 22,
    opacity: 0.95,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: ALERT_BACKDROP,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    paddingHorizontal: 32,
  },
  modalContent: {
    backgroundColor: ALERT_CARD_BG,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: ALERT_CARD_BORDER,
    padding: 32,
    width: '100%' as const,
    maxWidth: 400,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: ALERT_CARD_SHADOW_OPACITY,
    shadowRadius: 24,
    elevation: 8,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800' as const,
    color: '#00B4DB',
    marginBottom: 16,
    textAlign: 'center' as const,
  },
  inlineBanner: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    backgroundColor: ALERT_CARD_BG,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: ALERT_CARD_BORDER,
    paddingVertical: 12,
    paddingHorizontal: 24,
    marginHorizontal: 32,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: ALERT_CARD_SHADOW_OPACITY,
    shadowRadius: 12,
    elevation: 6,
  },
};

