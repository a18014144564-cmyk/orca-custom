import { Trash2 } from 'lucide-react-native'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Dimensions, Pressable, Text, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming
} from 'react-native-reanimated'
import {
  COMMIT_VELOCITY,
  FLICK_SPRING,
  projectedRelease,
  RUBBER_BAND
} from '../../components/motion/gesture-release-motion'
import { SETTLE_SPRING } from '../../components/motion/sheet-motion-values'
import { useReduceMotion } from '../../platform/accessibility/use-reduced-motion'
import { triggerEdgeBump, triggerMediumImpact } from '../../platform/haptics/haptics'
import { feedback, typography } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'

const REVEAL_WIDTH = 80
const DIRECT_CLEAR_OFFSET = -124
const DIRECT_CLEAR_FLICK_MIN_OFFSET = -32
const DIRECT_CLEAR_VELOCITY = -650
const ROW_SETTLE = { ...SETTLE_SPRING, duration: 280, overshootClamping: true }
const ROW_FLICK = { ...FLICK_SPRING, duration: 260 }
const DRAG_CLICK_WINDOW_MS = 400

type SwipeHandle = { shut: () => void }
let activeSwipeHandle: SwipeHandle | null = null

function claimSwipeHandle(handle: SwipeHandle): void {
  if (activeSwipeHandle !== handle) {
    activeSwipeHandle?.shut()
    activeSwipeHandle = handle
  }
}

function releaseSwipeHandle(handle: SwipeHandle): void {
  if (activeSwipeHandle === handle) {
    activeSwipeHandle = null
  }
}

function rubberBand(overshoot: number, width: number): number {
  'worklet'
  const band = RUBBER_BAND.edge
  return (overshoot * width * band) / (width + band * overshoot)
}

const PASSTHROUGH_GUARD = (onPress: () => void) => onPress

export function MobileRunningSwipeClearRow({
  enabled,
  borderRadius,
  accessibilityLabel,
  onClear,
  children
}: {
  enabled: boolean
  borderRadius: number
  accessibilityLabel: string
  onClear: () => void
  children: (guardPress: (onPress: () => void) => () => void) => ReactNode
}) {
  if (!enabled) {
    return children(PASSTHROUGH_GUARD)
  }
  return (
    <MobileRunningSwipeClearRowInner
      borderRadius={borderRadius}
      accessibilityLabel={accessibilityLabel}
      onClear={onClear}
    >
      {children}
    </MobileRunningSwipeClearRowInner>
  )
}

function MobileRunningSwipeClearRowInner({
  borderRadius,
  accessibilityLabel,
  onClear,
  children
}: {
  borderRadius: number
  accessibilityLabel: string
  onClear: () => void
  children: (guardPress: (onPress: () => void) => () => void) => ReactNode
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const reducedMotion = useReduceMotion()
  const offset = useSharedValue(0)
  const start = useSharedValue(0)
  const pastCommit = useSharedValue(false)
  const dismissing = useSharedValue(false)
  const dragEndedAt = useSharedValue(0)
  const reduced = useSharedValue(reducedMotion)
  const rowWidth = Dimensions.get('window').width

  useEffect(() => {
    reduced.value = reducedMotion
  }, [reduced, reducedMotion])

  const settle = useCallback(
    (to: number, velocity = 0, flicked = false) => {
      'worklet'
      return reduced.value
        ? withTiming(to, { duration: 0, reduceMotion: ReduceMotion.Never })
        : withSpring(to, {
            ...(flicked ? ROW_FLICK : ROW_SETTLE),
            velocity,
            reduceMotion: ReduceMotion.Never
          })
    },
    [reduced]
  )

  const [handle] = useState<SwipeHandle>(() => ({
    shut: () => {
      offset.value = settle(0)
    }
  }))

  const claim = useCallback(() => claimSwipeHandle(handle), [handle])
  useEffect(() => () => releaseSwipeHandle(handle), [handle])

  const triggerClear = useCallback(() => {
    releaseSwipeHandle(handle)
    triggerMediumImpact()
    onClear()
  }, [handle, onClear])

  const runDirectClear = useCallback(() => {
    'worklet'
    if (dismissing.value) {
      return
    }
    dismissing.value = true
    if (reduced.value) {
      runOnJS(triggerClear)()
      return
    }
    offset.value = withTiming(
      -rowWidth,
      { duration: 170, reduceMotion: ReduceMotion.Never },
      (finished) => {
        if (finished) {
          runOnJS(triggerClear)()
        }
      }
    )
  }, [dismissing, offset, reduced, rowWidth, triggerClear])

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-12, 12])
        .failOffsetY([-10, 10])
        .onBegin(() => {
          if (dismissing.value) {
            return
          }
          start.value = offset.value
          pastCommit.value = offset.value <= DIRECT_CLEAR_OFFSET
          runOnJS(claim)()
        })
        .onUpdate((event) => {
          if (dismissing.value) {
            return
          }
          const raw = start.value + event.translationX
          if (raw >= 0) {
            offset.value = 0
          } else if (raw < DIRECT_CLEAR_OFFSET) {
            offset.value = DIRECT_CLEAR_OFFSET - rubberBand(DIRECT_CLEAR_OFFSET - raw, rowWidth)
          } else {
            offset.value = raw
          }
          const committed = offset.value <= DIRECT_CLEAR_OFFSET
          if (committed !== pastCommit.value) {
            pastCommit.value = committed
            if (committed) {
              runOnJS(triggerEdgeBump)()
            }
          }
        })
        .onEnd((event) => {
          if (dismissing.value) {
            return
          }
          // oxlint-disable-next-line react/purity -- runs when gesture ends, not during render.
          dragEndedAt.value = Date.now()
          const velocity = event.velocityX
          const shouldDirectClear =
            offset.value <= DIRECT_CLEAR_OFFSET ||
            (velocity < DIRECT_CLEAR_VELOCITY && offset.value <= DIRECT_CLEAR_FLICK_MIN_OFFSET)
          if (shouldDirectClear) {
            runDirectClear()
            return
          }
          const flicked = Math.abs(velocity) > COMMIT_VELOCITY.row
          const projected = projectedRelease(offset.value, velocity)
          const openReveal = flicked ? velocity < 0 : projected < -REVEAL_WIDTH / 2
          offset.value = settle(openReveal ? -REVEAL_WIDTH : 0, velocity, flicked)
        }),
    [claim, dismissing, dragEndedAt, offset, pastCommit, rowWidth, runDirectClear, settle, start]
  )

  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: offset.value }] }), [offset])
  const railStyle = useAnimatedStyle(() => ({ opacity: offset.value < -1 ? 1 : 0 }), [offset])
  const stretchStyle = useAnimatedStyle(
    () => ({ width: Math.max(0, -offset.value - REVEAL_WIDTH + 2) }),
    [offset]
  )

  const handleActionPress = useCallback(() => {
    if (dismissing.value) {
      return
    }
    dismissing.value = true
    if (reducedMotion) {
      triggerClear()
      return
    }
    offset.value = withTiming(
      -rowWidth,
      { duration: 170, reduceMotion: ReduceMotion.Never },
      (finished) => {
        if (finished) {
          runOnJS(triggerClear)()
        }
      }
    )
  }, [dismissing, offset, reducedMotion, rowWidth, triggerClear])
  const guardPress = useCallback(
    (onPress: () => void) => () => {
      if (dismissing.value || Date.now() - dragEndedAt.value < DRAG_CLICK_WINDOW_MS) {
        return
      }
      if (offset.value < -1) {
        handle.shut()
        return
      }
      onPress()
    },
    [dismissing, dragEndedAt, handle, offset]
  )

  return (
    <View style={[styles.clip, { borderRadius }]}>
      <Animated.View pointerEvents="box-none" style={[styles.rail, railStyle]}>
        <Animated.View
          pointerEvents="none"
          style={[styles.stretch, { backgroundColor: colors.statusRed }, stretchStyle]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          onPress={handleActionPress}
          style={({ pressed }) => [
            styles.clearAction,
            { backgroundColor: colors.statusRed },
            pressed && styles.actionPressed
          ]}
        >
          <Trash2 size={16} color="#ffffff" strokeWidth={2.2} />
          <Text style={styles.clearText}>清理</Text>
        </Pressable>
      </Animated.View>
      <GestureDetector gesture={pan} touchAction="pan-y">
        <Animated.View style={rowStyle}>{children(guardPress)}</Animated.View>
      </GestureDetector>
    </View>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  clip: { overflow: 'hidden' },
  rail: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  stretch: { position: 'absolute', top: 0, right: REVEAL_WIDTH - 1, bottom: 0 },
  clearAction: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: REVEAL_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3
  },
  actionPressed: { opacity: feedback.pressedOpacity },
  clearText: { fontSize: typography.metaSize, fontWeight: '600', color: '#ffffff' }
}))
