# FuelTrack

Mobile-first petrol bunk management application built with React, TypeScript, Vite and Firebase.

## Local setup

1. Copy `.env.example` to `.env.local`.
2. Create a Firebase project and register a Web App.
3. Enable Firebase Authentication Phone provider.
4. Create a Firestore database and enable Firebase Storage.
5. Add the Firebase Web App values to `.env.local`.
6. Run `npm install`.
7. Run `npm run dev`.

## Firebase deployment

```bash
npm install -g firebase-tools
firebase login
firebase use --add
firebase deploy --only firestore:rules,firestore:indexes,storage
cd functions
npm install
cd ..
firebase deploy --only functions
```

Owner access must be created by a trusted backend process. Public owner registration and demo workers are not included.
