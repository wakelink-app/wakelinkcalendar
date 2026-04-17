/**
 * Centralized logging utility
 * Provides consistent logging across the app with proper dev/prod handling
 */

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

/**
 * Log levels
 */
export enum LogLevel {
  DEBUG = 'DEBUG',
  INFO = 'INFO',
  WARN = 'WARN',
  ERROR = 'ERROR',
}

/**
 * Logger interface
 */
interface Logger {
  debug: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

/**
 * Create a logger with a context prefix
 */
export function createLogger(context: string): Logger {
  const prefix = `[${context}]`;

  return {
    debug: (...args: unknown[]) => {
      if (__DEV__) {
        console.log(prefix, ...args);
      }
    },
    info: (...args: unknown[]) => {
      if (__DEV__) {
        console.log(prefix, ...args);
      }
    },
    warn: (...args: unknown[]) => {
      if (__DEV__) {
        console.warn(prefix, ...args);
      }
    },
    error: (...args: unknown[]) => {
      // Always log errors, even in production (but could be sent to error tracking service)
      console.error(prefix, ...args);
    },
  };
}

/**
 * Default logger for general use
 */
export const logger = createLogger('App');

