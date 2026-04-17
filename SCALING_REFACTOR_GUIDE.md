# Scaling Refactoring Guide

This guide explains how to refactor all app screens to use the new scaling utilities (`s()`, `ms()`, `hit()`) from `utils/scale.ts`.

## Scaling Utilities

Located in `utils/scale.ts`:
- **`s(n)`**: Scale spacing/sizes (padding, margin, radius, widths/heights)
- **`ms(n)`**: Moderate-scale fonts with clamping (12-72) to keep text readable
- **`hit(n)`**: Scale button heights, minimum 44 for accessibility

## Refactoring Pattern

### 1. Import the scaling utilities

**Before:**
```typescript
import { useScaling } from '../utils/scaling';
```

**After:**
```typescript
import { s, ms, hit } from '../utils/scale';
```

### 2. Remove old scaling hook usage

**Before:**
```typescript
const { s } = useScaling();
const fontSize = s(16, 'width');
```

**After:**
```typescript
// No hook needed - functions are direct imports
const fontSize = ms(16); // Use ms() for fonts
```

### 3. Replace hardcoded values in StyleSheet

#### Font Sizes → `ms()`
```typescript
// Before
fontSize: 16,
fontSize: 32,
fontSize: 14,

// After
fontSize: ms(16),
fontSize: ms(32),
fontSize: ms(14),
```

#### Spacing (padding, margin, gap) → `s()`
```typescript
// Before
padding: Theme.spacing.lg,  // 32
paddingHorizontal: 24,
marginTop: 16,
gap: 8,

// After
padding: s(32),
paddingHorizontal: s(24),
marginTop: s(16),
gap: s(8),
```

#### Border Radius → `s()`
```typescript
// Before
borderRadius: Theme.borderRadius.lg,  // 24
borderRadius: 16,
borderRadius: 12,

// After
borderRadius: s(24),
borderRadius: s(16),
borderRadius: s(12),
```

#### Widths/Heights → `s()`
```typescript
// Before
width: 40,
height: 40,
minWidth: 200,
minHeight: 140,

// After
width: s(40),
height: s(40),
minWidth: s(200),
minHeight: s(140),
```

#### Button Heights → `hit()`
```typescript
// Before
minHeight: 56,
minHeight: 44,

// After
minHeight: hit(56),
minHeight: hit(44),
```

#### Icon Sizes → `s()`
```typescript
// Before
<Ionicons name="arrow-back" size={24} />
<Ionicons name="close" size={28} />

// After
<Ionicons name="arrow-back" size={s(24)} />
<Ionicons name="close" size={s(28)} />
```

#### Line Heights → Calculate from font size
```typescript
// Before
lineHeight: 24,
lineHeight: 20,

// After
lineHeight: ms(16) * 1.5,  // 1.5x for body text
lineHeight: ms(32) * 1.25, // 1.25x for headings
```

### 4. Replace Theme.spacing references

**Before:**
```typescript
padding: Theme.spacing.lg,      // 32
padding: Theme.spacing.md,      // 24
padding: Theme.spacing.sm,      // 16
padding: Theme.spacing.xs,      // 8
padding: Theme.spacing.xl,      // 40
padding: Theme.spacing.xxl,     // 48
```

**After:**
```typescript
padding: s(32),
padding: s(24),
padding: s(16),
padding: s(8),
padding: s(40),
padding: s(48),
```

### 5. Replace Theme.borderRadius references

**Before:**
```typescript
borderRadius: Theme.borderRadius.sm,  // 12
borderRadius: Theme.borderRadius.md,  // 16
borderRadius: Theme.borderRadius.lg, // 24
borderRadius: Theme.borderRadius.xl, // 32
```

**After:**
```typescript
borderRadius: s(12),
borderRadius: s(16),
borderRadius: s(24),
borderRadius: s(32),
```

### 6. Move inline styles to StyleSheet

**Before:**
```typescript
<View style={[styles.container, { padding: s(Theme.spacing.lg), fontSize: s(16) }]}>
```

**After:**
```typescript
// In StyleSheet
container: {
  padding: s(32),
  // ...
},
text: {
  fontSize: ms(16),
  // ...
},

// In JSX
<View style={styles.container}>
  <Text style={styles.text}>...</Text>
</View>
```

## Files Already Refactored

✅ `app/onboarding/screen1.tsx`
✅ `app/onboarding/screen2.tsx`
✅ `app/rental-duration.tsx`
✅ `app/waiting-for-owner.tsx`
✅ `app/waiting-for-owner-offer.tsx`
✅ `app/date-time-selection.tsx`
✅ `app/(tabs)/index.tsx`
✅ `app/(tabs)/_layout.tsx`
✅ `app/(tabs)/bookings.tsx`
✅ `app/login.tsx`
✅ `app/notifications.tsx` (partially - needs StyleSheet cleanup)

## Files Still Needing Refactoring

### High Priority (Main User Flows)
- `app/location-confirm.tsx`
- `app/renter-decision.tsx`
- `app/owner-select-listing-time.tsx`
- `app/owner-hub-new-requests.tsx`
- `app/owner-hub.tsx`
- `app/(tabs)/profile.tsx`

### Medium Priority (Auth & Setup)
- `app/signup.tsx`
- `app/verify-email.tsx`
- `app/setup-profile.tsx`
- `app/forgot-password.tsx`
- `app/change-password.tsx`
- `app/edit-profile.tsx`

### Lower Priority (Owner Screens)
- All `app/owner-*.tsx` files
- All `app/waiting-for-*.tsx` files
- All `app/renter-*.tsx` files

### Components
- All files in `components/` directory

## Quick Reference: Theme.spacing Values

- `Theme.spacing.xs` = 8 → `s(8)`
- `Theme.spacing.sm` = 16 → `s(16)`
- `Theme.spacing.md` = 24 → `s(24)`
- `Theme.spacing.lg` = 32 → `s(32)`
- `Theme.spacing.xl` = 40 → `s(40)`
- `Theme.spacing.xxl` = 48 → `s(48)`

## Quick Reference: Theme.borderRadius Values

- `Theme.borderRadius.sm` = 12 → `s(12)`
- `Theme.borderRadius.md` = 16 → `s(16)`
- `Theme.borderRadius.lg` = 24 → `s(24)`
- `Theme.borderRadius.xl` = 32 → `s(32)`

## Testing Checklist

After refactoring each file:
- [ ] Import `s, ms, hit` from `utils/scale`
- [ ] Remove `useScaling` hook if present
- [ ] Replace all `fontSize` with `ms()`
- [ ] Replace all spacing with `s()`
- [ ] Replace all `borderRadius` with `s()`
- [ ] Replace all button `minHeight` with `hit()`
- [ ] Replace all icon `size` props with `s()`
- [ ] Calculate `lineHeight` from font size
- [ ] Test on iPhone SE (smallest)
- [ ] Test on iPhone 15 Pro (base)
- [ ] Test on iPhone 15 Pro Max (largest)

