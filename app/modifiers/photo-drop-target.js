import { modifier } from 'ember-modifier';

export default modifier((element, [choose, enabled, creating]) => {
  const reset = () => element.classList.remove('photo-dragging');

  function dragOver(event) {
    const transfer = event.dataTransfer;
    if (!transfer?.types.includes('Files')) return;

    // File contents are unavailable until drop. Some browsers also omit MIME
    // types during the drag, so leave final validation to the photo picker.
    event.preventDefault();
    const canDrop =
      enabled &&
      !creating &&
      !Array.from(transfer.items).some(
        (item) =>
          item.kind === 'file' && item.type && !item.type.startsWith('image/')
      );
    transfer.dropEffect = canDrop ? 'copy' : 'none';
    element.classList.toggle('photo-dragging', canDrop);
  }

  function dragLeave(event) {
    // Crossing an OpenLayers canvas or control is still inside the map.
    if (!element.contains(event.relatedTarget)) reset();
  }

  function drop(event) {
    reset();
    if (!event.dataTransfer?.types.includes('Files')) return;
    // Always prevent the browser from navigating to the dropped file, even when
    // the drop is not accepted (creation mode, or no identity connected).
    event.preventDefault();
    if (enabled && !creating) choose(event.dataTransfer.files);
  }

  element.addEventListener('dragenter', dragOver);
  element.addEventListener('dragover', dragOver);
  element.addEventListener('dragleave', dragLeave);
  element.addEventListener('drop', drop);
  return () => {
    reset();
    element.removeEventListener('dragenter', dragOver);
    element.removeEventListener('dragover', dragOver);
    element.removeEventListener('dragleave', dragLeave);
    element.removeEventListener('drop', drop);
  };
});
