export function shirtNumber(player, squad) {
  const numbers = player?.squad_numbers;
  return squad && numbers && Object.hasOwn(numbers, squad) && numbers[squad]
    ? numbers[squad] : player?.number ?? '';
}
