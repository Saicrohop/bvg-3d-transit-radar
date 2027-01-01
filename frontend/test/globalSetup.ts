// Run every test with a non-Berlin device timezone so Berlin-time logic cannot
// accidentally depend on the host clock settings.
export default function setup() {
  process.env.TZ = 'America/Sao_Paulo'
}
