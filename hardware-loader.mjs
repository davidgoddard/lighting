// Preview deliberately avoids loading native serial/USB modules or contacting hardware.
export let ReadlineParser, SerialPort, usb;
if (!process.argv.includes('--preview')) {
  ({ ReadlineParser } = await import('@serialport/parser-readline'));
  ({ SerialPort } = await import('serialport'));
  ({ default: usb } = await import('usb'));
}
