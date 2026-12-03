#!/usr/bin/env bash
# Source this after the v3.15.0 checkout has been transferred.
# No installation, service startup, global configuration or key replacement.
export JAVA_HOME='/usr/lib/jvm/java-17-openjdk-17.0.20.0.8-1.1.0.2.1.al8.x86_64'
export ANDROID_HOME='/opt/shared/android-sdk'
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$JAVA_HOME/bin:/opt/gradle-9.5.0/bin:$ANDROID_HOME/platform-tools:$PATH"
