import { useCallback } from 'react';
import { triggerLightPress } from '../utils/haptics';

/**
 * Hook that wraps an onPress handler with light haptic feedback
 * Use this for any button or pressable element
 * Supports functions with any number of parameters
 * 
 * @example
 * const handlePress = useHapticPress(() => {
 *   // your button logic
 * });
 * 
 * <TouchableOpacity onPress={handlePress}>
 *   <Text>Button</Text>
 * </TouchableOpacity>
 * 
 * @example
 * const handleToggle = useHapticPress((id: string, value: boolean) => {
 *   // your toggle logic
 * });
 * 
 * <Switch onValueChange={() => handleToggle(id, value)} />
 */
export const useHapticPress = <T extends (...args: any[]) => any>(onPress?: T) => {
  return useCallback((...args: Parameters<T>) => {
    triggerLightPress();
    onPress?.(...args);
  }, [onPress]) as T;
};

