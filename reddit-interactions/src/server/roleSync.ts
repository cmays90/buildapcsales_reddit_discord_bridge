import {reddit} from '@devvit/web/server'
import {
  CATCH_ALL_DISCORD_ROLE_NAME,
  CATCH_ALL_ROLE_NAME,
  createPickerMessage,
  discordRoleNameForFlair,
  ensureRoleIds,
  getPickerState,
  type PickerOption,
  pinMessage,
  updatePickerOptions,
} from './discord.ts'
import {logWarn} from './log.ts'

/** Discord string-select components cap at 25 options each. */
const MAX_OPTIONS_PER_SELECT = 25

/** Discord messages cap at 5 action rows, so at most 5 select menus. */
const MAX_SELECT_ROWS = 5

/**
 * The picker's overall option cap: one select menu's worth of options
 * wouldn't fit buildapcsales' flair count (34+), so the picker spreads
 * options across up to MAX_SELECT_ROWS select menus (see chunkOptions) -
 * raising the real limit to 125 options.
 */
const MAX_PICKER_OPTIONS = MAX_OPTIONS_PER_SELECT * MAX_SELECT_ROWS

/** Placeholder text for a role-picker message the bot creates itself. */
const PICKER_PLACEHOLDER = 'Choose notification categories'

/**
 * Caps the option list at the picker's overall limit, keeping the
 * alphabetically first ones. Returns whether truncation happened so the
 * caller can log it.
 */
export function clampOptions(options: readonly PickerOption[]): {
  options: PickerOption[]
  truncated: boolean
} {
  if (options.length <= MAX_PICKER_OPTIONS)
    return {options: [...options], truncated: false}
  const sorted = [...options].sort((a, b) => a.label.localeCompare(b.label))
  return {options: sorted.slice(0, MAX_PICKER_OPTIONS), truncated: true}
}

/** Splits an option list into groups of at most MAX_OPTIONS_PER_SELECT, preserving order. */
export function chunkOptions(
  options: readonly PickerOption[],
): PickerOption[][] {
  const chunks: PickerOption[][] = []
  for (let i = 0; i < options.length; i += MAX_OPTIONS_PER_SELECT) {
    chunks.push(options.slice(i, i + MAX_OPTIONS_PER_SELECT))
  }
  return chunks.length ? chunks : [[]]
}

/**
 * A row's placeholder: the base text alone for a single-row picker, or with
 * an alphabetical range appended (from the row's first and last option's
 * initial) when there are multiple rows to tell them apart.
 */
export function placeholderFor(
  chunk: readonly PickerOption[],
  totalRows: number,
): string {
  if (totalRows <= 1 || chunk.length === 0) return PICKER_PLACEHOLDER
  const first = chunk[0]?.label[0]?.toUpperCase() ?? ''
  const last = chunk[chunk.length - 1]?.label[0]?.toUpperCase() ?? ''
  const range = first === last ? first : `${first}–${last}`
  return `${PICKER_PLACEHOLDER} (${range})`
}

/**
 * Compares the picker's current options against the desired set (by role
 * id). Returns the new option list if they differ, `undefined` if the
 * picker already matches — so the caller can skip a no-op PATCH.
 */
export function diffOptions(
  current: readonly PickerOption[],
  desired: readonly PickerOption[],
): PickerOption[] | undefined {
  const currentIds = new Set(current.map(o => o.value))
  const desiredIds = new Set(desired.map(o => o.value))
  const sameIds =
    currentIds.size === desiredIds.size &&
    [...currentIds].every(id => desiredIds.has(id))
  const sameLabels = current.every(c => {
    const match = desired.find(d => d.value === c.value)
    return match !== undefined && match.label === c.label
  })
  if (sameIds && sameLabels) return undefined
  return [...desired]
}

/**
 * Ensures a Discord role exists for every post flair currently on the
 * subreddit (plus the always-offered catch-all role), then keeps the pinned
 * role-picker message's options in sync with that same set — adding roles
 * for new flairs and pruning options for flairs that no longer exist.
 * Never touches which roles a member already holds.
 *
 * If `pickerMessageId` is missing, or points at a message that's been
 * deleted, a new picker message is created and pinned in its place. Returns
 * the message id actually used so the caller can persist a newly-created one,
 * plus the full roleName -> id map so the caller can refresh the cache
 * postAnnouncement reads from instead of hitting Discord on every post.
 */
export async function syncFlairRoles(opts: {
  subredditName: string
  guildId: string
  pickerChannelId: string
  pickerMessageId: string | undefined
  botToken: string
}): Promise<{pickerMessageId: string; roleIds: Record<string, string>}> {
  const {subredditName, guildId, pickerChannelId, pickerMessageId, botToken} =
    opts

  const templates = await reddit.getPostFlairTemplates(subredditName)
  const flairNames = [
    ...new Set(
      templates.map(t => t.text).filter((text): text is string => !!text),
    ),
  ]
  const desired = [
    {label: CATCH_ALL_ROLE_NAME, roleName: CATCH_ALL_DISCORD_ROLE_NAME},
    ...flairNames.map(name => ({
      label: name,
      roleName: discordRoleNameForFlair(name),
    })),
  ]
  const resolvedIds = await ensureRoleIds(
    guildId,
    botToken,
    desired.map(d => d.roleName),
  )
  // ensureRoleIds returns one id per input name, same order (see its doc
  // comment), so this index always lands on a real value.
  const roleIds = Object.fromEntries(
    desired.map(({roleName}, i) => [roleName, resolvedIds[i] as string]),
  )
  const desiredOptions = desired.map(({label, roleName}) => ({
    label,
    value: roleIds[roleName] as string,
  }))

  const {options: clamped, truncated} = clampOptions(desiredOptions)
  if (truncated) {
    logWarn('role picker truncated: too many flairs', {
      subreddit: subredditName,
      flairCount: desiredOptions.length,
      limit: MAX_PICKER_OPTIONS,
    })
  }

  if (pickerMessageId) {
    const current = await getPickerState(
      pickerChannelId,
      pickerMessageId,
      botToken,
    )
    if (current) {
      const currentFlat = current.rows.flatMap(row => row.options)
      const next = diffOptions(currentFlat, clamped)
      if (next) {
        const chunks = chunkOptions(next)
        await updatePickerOptions(
          pickerChannelId,
          pickerMessageId,
          botToken,
          chunks,
          chunks.map(chunk => placeholderFor(chunk, chunks.length)),
        )
      }
      return {pickerMessageId, roleIds}
    }
    logWarn('role picker message missing; recreating', {
      subreddit: subredditName,
      pickerChannelId,
      pickerMessageId,
    })
  }

  const newChunks = chunkOptions(clamped)
  const newMessageId = await createPickerMessage(
    pickerChannelId,
    botToken,
    newChunks,
    newChunks.map(chunk => placeholderFor(chunk, newChunks.length)),
  )
  await pinMessage(pickerChannelId, newMessageId, botToken)
  return {pickerMessageId: newMessageId, roleIds}
}
