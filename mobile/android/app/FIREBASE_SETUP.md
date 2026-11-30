# Firebase Cloud Messaging Setup

## Prerequisites

1. Create a Firebase project at https://console.firebase.google.com/
2. Add an Android app to your Firebase project with package name: `com.coffeeshopmobile`

## Configuration Steps

### 1. Download google-services.json

1. In the Firebase Console, go to Project Settings
2. Select your Android app
3. Download the `google-services.json` file
4. Replace the placeholder `google-services.json` in this directory with your downloaded file

### 2. Required Fields

The `google-services.json` file should contain:
- `project_number`: Your Firebase project number
- `mobilesdk_app_id`: Your app's Firebase SDK ID
- `android_client_info.package_name`: Must be `com.coffeeshopmobile`
- `current_key`: Your Firebase API key

### 3. Verify Installation

After replacing the file:
```bash
cd android
./gradlew clean
cd ..
npm run android
```

### 4. Backend Integration

Make sure your backend server has the Firebase Admin SDK configured to send push notifications using your Firebase service account key.

## Testing

Once configured, the app will:
1. Request notification permission on first launch (Android 13+)
2. Generate an FCM token
3. Register the token with your backend
4. Receive push notifications for messages and feed activity

## Security Note

⚠️ Never commit the real `google-services.json` file with actual credentials to version control.
Add it to `.gitignore` if not already present.
