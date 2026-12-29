import {StyleSheet} from 'react-native';

import type {Theme} from '../../../utils/types';

export const createStyles = (theme: Theme) =>
  StyleSheet.create({
    statusWrap: {
      width: 260,
      alignItems: 'center',
      gap: theme.spacing.m,
    },
    status: {
      ...theme.typography.bodyS,
      color: theme.colors.onSurfaceVariant,
      textAlign: 'center',
    },
    logo: {
      borderRadius: 22,
    },
    card: {
      width: '100%',
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.border,
      borderWidth: 1,
      borderRadius: 14,
      padding: 14,
      gap: 4,
    },
    badge: {
      alignSelf: 'flex-start',
      fontSize: 11,
      fontWeight: '600',
      color: '#a33a0c',
      backgroundColor: '#ffe6da',
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 1,
      overflow: 'hidden',
      marginBottom: 4,
    },
    cardRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      gap: 8,
    },
    modelName: {
      ...theme.typography.bodyS,
      fontWeight: '600',
      color: theme.colors.onSurface,
      flexShrink: 1,
    },
    modelSize: {
      fontSize: 12.5,
      color: theme.colors.onSurfaceVariant,
    },
    deviceLine: {
      fontSize: 12.5,
      color: theme.colors.onSurfaceVariant,
    },
    cta: {
      width: '100%',
      borderRadius: 9,
    },
    link: {
      fontSize: 12.5,
      color: theme.colors.onSurfaceVariant,
      textDecorationLine: 'underline',
    },
    progressBar: {
      width: '100%',
      height: 6,
      borderRadius: 3,
    },
  });
