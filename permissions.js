// Permission names that the bridge understands. Availability always comes
// from DSH's live preset catalog, never from a platform assumption.
export const supportedPermissions = [
  'read-only',
  'workspace-write',
  'danger-full-access',
]

// DSH options are { value, name, description? }. Keep the selectable value
// separate from its display label so Windows and localized catalogs work.
export function permissionOptions(permissionPresets) {
  const options = permissionPresets.catalog()?.options ?? []
  const result = []
  for (const option of options) {
    const value =
      typeof option === 'string'
        ? option
        : typeof option?.value === 'string'
          ? option.value
          : option?.name
    const label =
      typeof option === 'object' && typeof option?.name === 'string'
        ? option.name
        : value
    if (
      typeof value !== 'string' ||
      !supportedPermissions.includes(value) ||
      result.some((item) => item.value === value)
    )
      continue
    result.push({
      value,
      label,
      ...(typeof option?.description === 'string' && option.description
        ? { description: option.description }
        : {}),
    })
  }
  return result
}

export function permissionValues(permissionPresets) {
  return permissionOptions(permissionPresets).map((option) => option.value)
}
