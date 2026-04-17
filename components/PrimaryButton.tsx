import React from 'react';
import { TouchableOpacity, Text, StyleSheet, ViewStyle, TextStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Theme } from '../constants/Theme';
import { triggerLightPress } from '../utils/haptics';

interface PrimaryButtonProps {
  title: string;
  onPress: () => void;
  style?: ViewStyle;
  textStyle?: TextStyle;
  gradientStyle?: ViewStyle;
}

export const PrimaryButton: React.FC<PrimaryButtonProps> = ({
  title,
  onPress,
  style,
  textStyle,
  gradientStyle,
}) => {
  const handlePress = () => {
    triggerLightPress();
    onPress();
  };

  return (
    <TouchableOpacity
      onPress={handlePress}
      style={[styles.buttonContainer, style]}
      activeOpacity={0.8}
    >
      <LinearGradient
        colors={Theme.gradients.miamiNeon}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.gradient, gradientStyle]}
      >
        <Text style={[styles.buttonText, textStyle]}>{title}</Text>
      </LinearGradient>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  buttonContainer: {
    width: '100%',
    borderRadius: Theme.borderRadius.xl,
    overflow: 'hidden',
    ...Theme.shadows.button,
  },
  gradient: {
    paddingVertical: Theme.spacing.md,
    paddingHorizontal: Theme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    ...Theme.typography.h2,
    fontSize: 18,
    color: Theme.colors.white,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
});

