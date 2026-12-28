// Run every test with a non-Berlin device timezone so Berlin-time logic cannot
// accidentally depend on the host clock settings.
module.exports = async () => {
  process.env.TZ = 'America/Sao_Paulo';
};
