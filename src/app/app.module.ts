import { CUSTOM_ELEMENTS_SCHEMA, ErrorHandler, NgModule } from '@angular/core';
import { AngularFireModule } from '@angular/fire/compat';
import { AngularFireAuthModule, USE_EMULATOR as AUTH_EMULATOR } from '@angular/fire/compat/auth';
import { AngularFireAuthGuard } from '@angular/fire/compat/auth-guard';
import {
  AngularFirestoreModule,
  USE_EMULATOR as FIRESTORE_EMULATOR,
} from '@angular/fire/compat/firestore';
import {
  AngularFireStorageModule,
  USE_EMULATOR as STORAGE_EMULATOR,
} from '@angular/fire/compat/storage';
import { BrowserModule } from '@angular/platform-browser';
import { RouteReuseStrategy } from '@angular/router';
import { SplashScreen } from '@ionic-native/splash-screen/ngx';
import { StatusBar } from '@ionic-native/status-bar/ngx';
import { IonicModule, IonicRouteStrategy } from '@ionic/angular';
import { environment } from './../environments/environment';
import { AppRoutingModule } from './app-routing.module';
import { AppComponent } from './app.component';
// import { Facebook } from "@ionic-native/facebook/ngx";
import { EmailComposer } from '@ionic-native/email-composer/ngx';
import { SocialSharing } from '@ionic-native/social-sharing/ngx';
import { Geolocation } from '@ionic-native/geolocation/ngx';
// import { Diagnostic } from '@ionic-native/diagnostic/ngx';
import { AndroidPermissions } from '@ionic-native/android-permissions/ngx';
// import { LocationAccuracy } from '@ionic-native/location-accuracy/ngx';
import { HttpClientModule } from '@angular/common/http';
import { Player2GameComponent } from './shared/player2-game/player2-game.component';
import { StopwatchModule } from './shared/stopwatch/stopwatch.module';
import { MessageService } from './message.service';
// import { SignInWithApple } from '@awesome-cordova-plugins/sign-in-with-apple/ngx';
import { Badge } from '@awesome-cordova-plugins/badge/ngx';
import { GlobalErrorHandler } from './core/global-error-handler';

// Only the `emulator` build configuration sets useEmulators.
const emulatorProviders = environment.useEmulators
  ? [
      { provide: AUTH_EMULATOR, useValue: ['http://127.0.0.1:9099'] },
      { provide: FIRESTORE_EMULATOR, useValue: ['127.0.0.1', 8080] },
      { provide: STORAGE_EMULATOR, useValue: ['127.0.0.1', 9199] },
    ]
  : [];

@NgModule({
  declarations: [AppComponent,Player2GameComponent],
  entryComponents: [Player2GameComponent],
  imports: [
    BrowserModule,
    IonicModule.forRoot(),
    AppRoutingModule,
    AngularFireModule.initializeApp(environment.firebase.config),
    AngularFirestoreModule,
    AngularFireAuthModule,
    AngularFireStorageModule,
    HttpClientModule,
    StopwatchModule,
  ],
  providers: [
    // SignInWithApple,
    AngularFireAuthGuard,
    StatusBar,
    SplashScreen,
    // Facebook,
    EmailComposer,
    SocialSharing,
    Geolocation,
    // Diagnostic,
    AndroidPermissions,
    // LocationAccuracy,
    MessageService,
    Badge,
    { provide: RouteReuseStrategy, useClass: IonicRouteStrategy },
    { provide: ErrorHandler, useClass: GlobalErrorHandler },
    ...emulatorProviders,
  ],
  bootstrap: [AppComponent],
  schemas: [CUSTOM_ELEMENTS_SCHEMA]
})
export class AppModule { }
