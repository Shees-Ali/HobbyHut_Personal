// Local testing only: `npx ng serve --configuration emulator` with the Firebase emulators running.
export const environment = {
  production: false,
  useEmulators: true,
  firebase: {
    config: {
      apiKey: 'emulator',
      authDomain: 'localhost',
      projectId: 'demo-hobbyhut',
      storageBucket: 'demo-hobbyhut.appspot.com',
      appId: 'emulator',
    },
  },
};
