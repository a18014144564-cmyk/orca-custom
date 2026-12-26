import { Plus, Send, X } from 'lucide-react-native'
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'

export function MobileDispatchBottomComposer(props: {
  visible: boolean
  targetLabel: string
  prompt: string
  suggestedAction: 'send-bound' | 'new-tab' | null
  busy: boolean
  bottomInset: number
  onPromptChange: (value: string) => void
  onClose: () => void
  onDispatch: (mode: 'send-bound' | 'new-tab') => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  if (!props.visible) {
    return null
  }
  return (
    <View style={[styles.wrap, { paddingBottom: Math.max(10, props.bottomInset) }]}>
      <View style={styles.header}>
        <Text style={styles.title} numberOfLines={1}>
          {t('dispatch.sendingToTarget', 'Send to {{target}}', { target: props.targetLabel })}
        </Text>
        <Pressable style={styles.closeBtn} onPress={props.onClose}>
          <X size={14} color={colors.textMuted} />
        </Pressable>
      </View>
      <TextInput
        style={styles.input}
        multiline
        value={props.prompt}
        onChangeText={props.onPromptChange}
        placeholder={t(
          'dispatch.promptPlaceholder',
          'Click a button under a Gemini reply to fill it here, then confirm and send…'
        )}
        placeholderTextColor={colors.textMuted}
      />
      <View style={styles.actions}>
        <Pressable
          disabled={props.busy}
          style={[
            styles.btn,
            props.suggestedAction === 'new-tab' ? styles.primaryBtn : styles.outlineBtn,
            props.busy && styles.btnBusy
          ]}
          onPress={() => props.onDispatch('new-tab')}
        >
          {props.busy ? (
            <ActivityIndicator
              size="small"
              color={props.suggestedAction === 'new-tab' ? colors.bgBase : colors.textPrimary}
            />
          ) : (
            <Plus
              size={13}
              color={props.suggestedAction === 'new-tab' ? colors.bgBase : colors.textPrimary}
            />
          )}
          <Text
            style={props.suggestedAction === 'new-tab' ? styles.primaryText : styles.outlineText}
          >
            {props.busy
              ? t('dispatch.sending', 'Sending…')
              : t('dispatch.newTabDispatch', 'New tab dispatch')}
          </Text>
        </Pressable>
        <Pressable
          disabled={props.busy}
          style={[
            styles.btn,
            props.suggestedAction === 'new-tab' ? styles.outlineBtn : styles.primaryBtn,
            props.busy && styles.btnBusy
          ]}
          onPress={() => props.onDispatch('send-bound')}
        >
          {props.busy ? (
            <ActivityIndicator
              size="small"
              color={props.suggestedAction === 'new-tab' ? colors.textPrimary : colors.bgBase}
            />
          ) : (
            <Send
              size={13}
              color={props.suggestedAction === 'new-tab' ? colors.textPrimary : colors.bgBase}
            />
          )}
          <Text
            style={props.suggestedAction === 'new-tab' ? styles.outlineText : styles.primaryText}
          >
            {props.busy
              ? t('dispatch.sending', 'Sending…')
              : t('dispatch.sendToBound', 'Send to bound')}
          </Text>
        </Pressable>
      </View>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  wrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel,
    paddingHorizontal: 12,
    paddingTop: 10,
    gap: 8
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, fontSize: 12, fontWeight: '500', color: colors.textMuted },
  closeBtn: { padding: 4 },
  input: {
    minHeight: 54,
    maxHeight: 110,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: colors.textPrimary,
    textAlignVertical: 'top'
  },
  actions: { flexDirection: 'row', gap: 8 },
  btn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    borderRadius: 8
  },
  primaryBtn: { backgroundColor: colors.textPrimary },
  btnBusy: { opacity: 0.65 },
  outlineBtn: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase
  },
  primaryText: { fontSize: 12, fontWeight: '600', color: colors.bgBase },
  outlineText: { fontSize: 12, fontWeight: '500', color: colors.textPrimary }
}))
