import React from 'react';
import { TouchableOpacity, TouchableOpacityProps } from 'react-native';
import { triggerLightPress } from '../utils/haptics';

/**
 * Drop-in replacement for TouchableOpacity that automatically adds haptic feedback
 * Use this instead of TouchableOpacity for all buttons throughout the app
 */
export const HapticTouchableOpacity: React.FC<TouchableOpacityProps> = ({
  onPress,
  ...props
}) => {
  const handlePress = (event: any) => {
    triggerLightPress();
    onPress?.(event);
  };

  return <TouchableOpacity {...props} onPress={handlePress} />;
};

