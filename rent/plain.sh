# What rent/boot.sh and rent/image.sh share. It is read by them, and does nothing by itself.

# Prints what it reads with a visible sign in place of each control character but
# line breaks and tabs, such as ␛ for escape, as plain in src/plain.ts does. It
# goes by the bytes of UTF-8, whatever the locale is: a unit may have none.
plain() {
  LC_ALL=C perl -pe 's/\r\n$/\n/; s/([\x01-\x08\x0b-\x1f])/"\xe2\x90" . chr(0x80 + ord $1)/ge; s/\x7f/\xe2\x90\xa1/g; s/\xc2[\x80-\x9f]/\xef\xbf\xbd/g'
}
