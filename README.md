# Guac Mobile UI

Mobile overlay extension for Apache Guacamole featuring a draggable top pill bar, swipeable navigation/Fn keys, sticky modifiers, two-way clipboard drawer, and raw Android keyboard input.

## Quick Deploy (Docker, Portainer, or Bare-Metal)

    curl -fsSL https://raw.githubusercontent.com/wikid24/guac-mobile-ui/main/deploy-guac-mobile.sh \
      | sudo bash -s -- https://github.com/wikid24/guac-mobile-ui/releases/latest/download/guac-mobile-ui.jar

## Deploy Options

    # Specific Docker container
    sudo bash deploy-guac-mobile.sh ./guac-mobile-ui.jar --container guacamole

    # All running Guacamole Docker containers on this host
    sudo bash deploy-guac-mobile.sh ./guac-mobile-ui.jar --all-docker

    # Bare-metal / custom extensions directory
    sudo bash deploy-guac-mobile.sh ./guac-mobile-ui.jar --dir /etc/guacamole/extensions

    # Install without restarting
    sudo bash deploy-guac-mobile.sh ./guac-mobile-ui.jar --no-restart

## Local Development

1. Edit files in `ext/`.
2. Build and deploy locally:

    ./build.sh
    sudo ./deploy-guac-mobile.sh ./guac-mobile-ui.jar

3. Push to `main` — GitHub Actions validates syntax, builds `guac-mobile-ui.jar`, and updates the `latest` release.
