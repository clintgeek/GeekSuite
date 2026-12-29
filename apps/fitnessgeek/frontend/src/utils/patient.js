/**
 * Who a printed report is for, from the signed-in account. The blood pressure
 * report once had one person's name and birthday typed into it, so anyone
 * else's export carried it.
 */
export function patientName(user) {
  if (!user) return '';
  const full = [user.firstName || user.first_name, user.lastName || user.last_name].filter(Boolean).join(' ');
  return user.name || full || user.username || (user.email ? String(user.email).split('@')[0] : '');
}

export function patientDetails(profile) {
  const age = Number(profile?.age);
  const sex = profile?.gender ? String(profile.gender) : '';
  const parts = [];
  if (Number.isFinite(age) && age > 0) parts.push(`${age} yr`);
  if (sex) parts.push(sex.charAt(0).toUpperCase() + sex.slice(1));
  return parts.join(' · ');
}
