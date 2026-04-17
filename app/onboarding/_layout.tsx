import { Stack } from 'expo-router';

export default function OnboardingLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        gestureEnabled: false,
        animation: 'none', // Disable default slide animation - we use custom Reanimated transitions
      }}
    >
      <Stack.Screen 
        name="screen1" 
        options={{ 
          gestureEnabled: false,
          animation: 'none',
        }} 
      />
      <Stack.Screen 
        name="screen2" 
        options={{ 
          gestureEnabled: false,
          animation: 'none',
        }} 
      />
    </Stack>
  );
}

