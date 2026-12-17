import { X } from 'lucide-react-native'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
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
const DIRECT_CLEAR_DIST = 104
const DIRECT_CLEAR_FLICK_MIN_DIST = 28
const DIRECT_CLEAR_VELOCITY = 600
const ROW_SETTLE = { ...SETTLE_SPRING, duration: 280, overshootClamping: true }
const ROW_FLICK = { ...FLICK_SPRING, duration: 260 }
const DRAG_CLICK_WINDOW_MS = 400
const DISMISS_RECOVERY_MS = 180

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
  actionLabel = '关闭',
  onClear,
  children
}: {
  enabled: boolean
  borderRadius: number
  accessibilityLabel: string
  actionLabel?: string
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
      actionLabel={actionLabel}
      onClear={onClear}
    >
      {children}
    </MobileRunningSwipeClearRowInner>
  )
}

function MobileRunningSwipeClearRowInner({
  borderRadius,
  accessibilityLabel,
  actionLabel,
  onClear,
  children
}: {
  borderRadius: number
  accessibilityLabel: string
  actionLabel: string
  onClear: () => void
  children: (guardPress: (onPress: () => void) => () => void) => ReactNode
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const reducedMotion = useReduceMotion()
  const offset = useSharedValue(0)
  const originX = useSharedValue(0)
  const pastCommit = useSharedValue(false)
  const dismissing = useSharedValue(false)
  const dragEndedAt = useSharedValue(0)
  const reduced = useSharedValue(reducedMotion)
  const recoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearRef = useRef(onClear)
  useLayoutEffect(() => {
    clearRef.current = onClear
  }, [onClear])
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
      if (!dismissing.value) {
        offset.value = settle(0)
      }
    }
  }))

  const claim = useCallback(() => claimSwipeHandle(handle), [handle])
  useEffect(
    () => () => {
      if (recoveryTimerRef.current) {
        clearTimeout(recoveryTimerRef.current)
      }
      releaseSwipeHandle(handle)
    },
    [handle]
  )

  const triggerClear = useCallback(() => {
    releaseSwipeHandle(handle)
    triggerMediumImpact()
    clearRef.current()
    // If the task resumed or got pinned mid-swipe and stayed mounted, bounce back instead of stranding a blank row.
    if (recoveryTimerRef.current) {
      clearTimeout(recoveryTimerRef.current)
    }
    recoveryTimerRef.current = setTimeout(() => {
      recoveryTimerRef.current = null
      dismissing.value = false
      offset.value = settle(0)
    }, DISMISS_RECOVERY_MS)
  }, [dismissing, handle, offset, settle])

  const runDirectClear = useCallback(
    (direction: 1 | -1) => {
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
        direction * rowWidth,
        { duration: 170, reduceMotion: ReduceMotion.Never },
        (finished) => {
          if (finished) {
            runOnJS(triggerClear)()
          }
        }
      )
    },
    [dismissing, offset, reduced, rowWidth, triggerClear]
  )

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .maxPointers(1)
        .activeOffsetX([-7, 7])
        .failOffsetY([-9, 9])
        .onBegin((event) => {
          if (dismissing.value) {
            return
          }
          // Native pan recognition can reset translationX after the first horizontal movement.
          originX.value = event.absoluteX - offset.value
          pastCommit.value = Math.abs(offset.value) >= DIRECT_CLEAR_DIST
          runOnJS(claim)()
        })
        .onUpdate((event) => {
          if (dismissing.value) {
            return
          }
          const raw = event.absoluteX - originX.value
          if (raw > DIRECT_CLEAR_DIST) {
            offset.value = DIRECT_CLEAR_DIST + rubberBand(raw - DIRECT_CLEAR_DIST, rowWidth)
          } else if (raw < -DIRECT_CLEAR_DIST) {
            offset.value = -DIRECT_CLEAR_DIST - rubberBand(-DIRECT_CLEAR_DIST - raw, rowWidth)
          } else {
            offset.value = raw
          }
          const committed = Math.abs(offset.value) >= DIRECT_CLEAR_DIST
          if (committed !== pastCommit.value) {
            pastCommit.value = committed
            if (committed) {
              runOnJS(triggerEdgeBump)()
            }
          }
        })
        .onEnd((event, success) => {
          if (dismissing.value) {
            return
          }
          // oxlint-disable-next-line react/purity -- runs when gesture ends, not during render.
          dragEndedAt.value = Date.now()
          if (!success) {
            offset.value = settle(0)
            return
          }
          const released = event.absoluteX - originX.value
          const velocity = event.velocityX
          const shouldDirectRight =
            released >= DIRECT_CLEAR_DIST ||
            (velocity > DIRECT_CLEAR_VELOCITY && released >= DIRECT_CLEAR_FLICK_MIN_DIST)
          if (shouldDirectRight) {
            runDirectClear(1)
            return
          }
          const shouldDirectLeft =
            released <= -DIRECT_CLEAR_DIST ||
            (velocity < -DIRECT_CLEAR_VELOCITY && released <= -DIRECT_CLEAR_FLICK_MIN_DIST)
          if (shouldDirectLeft) {
            runDirectClear(-1)
            return
          }
          const flicked = Math.abs(velocity) > COMMIT_VELOCITY.row
          const projected = projectedRelease(released, velocity)
          if (released > 0) {
            const openRight = flicked ? velocity > 0 : projected > REVEAL_WIDTH / 2
            offset.value = settle(openRight ? REVEAL_WIDTH : 0, velocity, flicked)
          } else if (released < 0) {
            const openLeft = flicked ? velocity < 0 : projected < -REVEAL_WIDTH / 2
            offset.value = settle(openLeft ? -REVEAL_WIDTH : 0, velocity, flicked)
          } else {
            offset.value = settle(0, velocity, flicked)
          }
        }),
    [claim, dismissing, dragEndedAt, offset, pastCommit, rowWidth, runDirectClear, settle, originX]
  )

  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: offset.value }] }), [offset])
  const rightRailStyle = useAnimatedStyle(() => ({ opacity: offset.value < -1 ? 1 : 0 }), [offset])
  const leftRailStyle = useAnimatedStyle(() => ({ opacity: offset.value > 1 ? 1 : 0 }), [offset])
  const rightStretchStyle = useAnimatedStyle(
    () => ({ width: Math.max(0, -offset.value - REVEAL_WIDTH + 2) }),
    [offset]
  )
  const leftStretchStyle = useAnimatedStyle(
    () => ({ width: Math.max(0, offset.value - REVEAL_WIDTH + 2) }),
    [offset]
  )

  const dismissToSide = useCallback(
    (direction: 1 | -1) => {
      if (dismissing.value) {
        return
      }
      dismissing.value = true
      if (reducedMotion) {
        triggerClear()
        return
      }
      offset.value = withTiming(
        direction * rowWidth,
        { duration: 170, reduceMotion: ReduceMotion.Never },
        (finished) => {
          if (finished) {
            runOnJS(triggerClear)()
          }
        }
      )
    },
    [dismissing, offset, reducedMotion, rowWidth, triggerClear]
  )

  const guardPress = useCallback(
    (onPress: () => void) => () => {
      if (dismissing.value || Date.now() - dragEndedAt.value < DRAG_CLICK_WINDOW_MS) {
        return
      }
      if (Math.abs(offset.value) > 1) {
        handle.shut()
        return
      }
      onPress()
    },
    [dismissing, dragEndedAt, handle, offset]
  )

  return (
    <View style={[styles.clip, { borderRadius }]}>
      <Animated.View pointerEvents="box-none" style={[styles.rail, leftRailStyle]}>
        <Animated.View
          pointerEvents="none"
          style={[styles.leftStretch, { backgroundColor: colors.statusRed }, leftStretchStyle]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          onPress={() => dismissToSide(1)}
          style={({ pressed }) => [
            styles.leftClearAction,
            { backgroundColor: colors.statusRed },
            pressed && styles.actionPressed
          ]}
        >
          <X size={16} color="#ffffff" strokeWidth={2.4} />
          <Text style={styles.clearText}>{actionLabel}</Text>
        </Pressable>
      </Animated.View>
      <Animated.View pointerEvents="box-none" style={[styles.rail, rightRailStyle]}>
        <Animated.View
          pointerEvents="none"
          style={[styles.stretch, { backgroundColor: colors.statusRed }, rightStretchStyle]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          onPress={() => dismissToSide(-1)}
          style={({ pressed }) => [
            styles.clearAction,
            { backgroundColor: colors.statusRed },
            pressed && styles.actionPressed
          ]}
        >
          <X size={16} color="#ffffff" strokeWidth={2.4} />
          <Text style={styles.clearText}>{actionLabel}</Text>
        </Pressable>
      </Animated.View>
      <GestureDetector gesture={pan} touchAction="pan-y">
        <Animated.View collapsable={false} style={rowStyle}>
          {children(guardPress)}
        </Animated.View>
      </GestureDetector>
    </View>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  clip: { overflow: 'hidden' },
  rail: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  stretch: { position: 'absolute', top: 0, right: REVEAL_WIDTH - 1, bottom: 0 },
  leftStretch: { position: 'absolute', top: 0, left: REVEAL_WIDTH - 1, bottom: 0 },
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
  leftClearAction: {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    width: REVEAL_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3
  },
  actionPressed: { opacity: feedback.pressedOpacity },
  clearText: { fontSize: typography.metaSize, fontWeight: '600', color: '#ffffff' }
}))
